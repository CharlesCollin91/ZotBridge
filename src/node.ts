/**
 * Local mode: run ZotBridge on your own computer with Node.js.
 *
 * Same code as the Cloudflare version (src/index.ts), plus:
 *   - settings saved in a JSON file instead of Workers KV,
 *   - the "This computer" storage (a folder on this machine),
 *   - listening on the home network, so an iPad or phone on the same Wi-Fi
 *     can sync while this computer is on.
 *
 * Start:  node dist/zotbridge-local.mjs
 * Options (environment variables):
 *   ZB_PORT      port to listen on (default 8787)
 *   ZB_DATA_DIR  where settings are saved (default ./zotbridge-data)
 *   ZB_DEBUG     "0" hides the request log (default "1")
 *   ZB_OPEN      "0" does not open the browser at start (default "1")
 *   ZB_LOG_FILE  write messages to this file instead of the window (used by ZotBridge-tray.ps1)
 */
import http from "node:http";
import os from "node:os";
import { promises as fs, mkdirSync, createWriteStream, existsSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { spawn, execFile } from "node:child_process";
import worker, { hostStorage } from "./index";
import { LocalFolderStorage } from "./storage/localfolder";
import type { Env } from "./config";

import { VERSION } from "./version";

// "ZotBridge.exe --version" (or "node zotbridge-local.mjs --version"): print the version and stop.
if (process.argv.includes("--version")) {
  console.log(VERSION);
  process.exit(0);
}

if (process.env.ZB_LOG_FILE) {
  // Started in the background (Windows tray): no window to print to.
  const log = createWriteStream(process.env.ZB_LOG_FILE, { flags: "a" });
  const write = (...parts: unknown[]) => log.write(`${new Date().toISOString()} ${parts.map(String).join(" ")}\n`);
  console.log = write;
  console.error = write;
}

if (Number(process.versions.node.split(".")[0]) < 20) {
  console.error(`ZotBridge needs Node.js 20 or newer (you have ${process.versions.node}). Get the LTS version at https://nodejs.org`);
  process.exit(1);
}

const PORT = Number(process.env.ZB_PORT ?? 8787);
const DATA_DIR = resolve(process.env.ZB_DATA_DIR ?? join(process.cwd(), "zotbridge-data"));
const SETTINGS_FILE = join(DATA_DIR, "settings.json");

/** A tiny Workers-KV look-alike backed by one JSON file. */
function fileKv() {
  mkdirSync(DATA_DIR, { recursive: true });
  let cache: Record<string, string> | null = null;
  const load = async () => {
    if (cache) return cache;
    try {
      cache = JSON.parse(await fs.readFile(SETTINGS_FILE, "utf8"));
    } catch {
      cache = {};
    }
    return cache!;
  };
  return {
    async get(key: string) {
      return (await load())[key] ?? null;
    },
    async put(key: string, value: string) {
      const data = await load();
      data[key] = value;
      const temp = SETTINGS_FILE + ".tmp";
      await fs.writeFile(temp, JSON.stringify(data, null, 2));
      await fs.rename(temp, SETTINGS_FILE);
    },
  };
}

/** Addresses other devices on the home network can use to reach this computer. */
export function lanAddresses(): string[] {
  const skip = /virtualbox|vmware|vethernet|wsl|hyper-v|docker|loopback|tailscale|zerotier|bluetooth/i;
  const found: { ip: string; score: number }[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      if (!priv) continue;
      // Wi-Fi / Ethernet first, virtual adapters (VirtualBox, WSL...) last.
      const score = (skip.test(name) ? 10 : 0) + (a.address.startsWith("192.168.56.") ? 5 : 0);
      found.push({ ip: a.address, score });
    }
  }
  if (!found.length) {
    // Unusual network: offer any external IPv4 address rather than nothing.
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) found.push({ ip: a.address, score: 20 });
    }
  }
  return found.sort((a, b) => a.score - b.score).map((f) => f.ip);
}

hostStorage.local = async (folder: string) => {
  const storage = new LocalFolderStorage(folder);
  await storage.ensureRoot();
  return storage;
};

hostStorage.diskFree = async (folder: string) => {
  // The folder may not exist yet: measure the nearest existing parent.
  let dir = resolve(folder);
  for (;;) {
    try {
      const st = await fs.statfs(dir);
      return st.bavail * st.bsize;
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  }
};

/** The computer's own "choose a folder" dialog (Windows, macOS, or Linux with zenity). */
hostStorage.pickFolder = (initial: string) =>
  new Promise((resolvePick, reject) => {
    const title = "Choose the folder where ZotBridge keeps your files";
    let cmd: string;
    let args: string[];
    if (process.platform === "win32") {
      const start = initial.replace(/'/g, "''");
      const script = [
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
        "Add-Type -AssemblyName System.Windows.Forms",
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog",
        `$d.Description = '${title}'`,
        "$d.ShowNewFolderButton = $true",
        `if ('${start}' -and (Test-Path -LiteralPath '${start}')) { $d.SelectedPath = '${start}' }`,
        "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }",
        "if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }",
      ].join("; ");
      cmd = "powershell.exe";
      args = ["-NoProfile", "-STA", "-NonInteractive", "-Command", script];
    } else if (process.platform === "darwin") {
      cmd = "osascript";
      args = ["-e", `POSIX path of (choose folder with prompt "${title}")`];
    } else {
      cmd = "zenity";
      args = ["--file-selection", "--directory", `--title=${title}`];
    }
    execFile(cmd, args, { windowsHide: false, encoding: "utf8" }, (err, stdout) => {
      const raw = String(stdout ?? "").trim();
      // Drop a trailing separator ("/Users/me/Files/"), but keep a drive root like "F:\\".
      const path = raw.length > 3 ? raw.replace(/[\\/]$/, "") : raw;
      if (path) return resolvePick(path);
      // Cancel: zenity and osascript exit with an error code and print nothing.
      if (!err || (err as NodeJS.ErrnoException).code !== "ENOENT") return resolvePick(null);
      reject(new Error("This computer has no folder picker. Type or paste the folder path instead."));
    });
  });

/**
 * Windows: "Run on start" is a shortcut in the user's Startup folder, made by
 * ZotBridge-tray.ps1 (next to this file), the same one the tray menu uses.
 */
if (process.platform === "win32") {
  // Next to ZotBridge.exe when packaged, next to zotbridge-local.mjs otherwise.
  const here = (process as { pkg?: unknown }).pkg ? dirname(process.execPath) : dirname(fileURLToPath(import.meta.url));
  const tray = join(here, "ZotBridge-tray.ps1");
  const link = join(process.env.APPDATA ?? join(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "ZotBridge.lnk");
  if (existsSync(tray)) {
    hostStorage.autostart = {
      get: () => existsSync(link),
      set: (on: boolean) =>
        new Promise((done, fail) =>
          execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tray, "-Autostart", on ? "on" : "off"], { windowsHide: true }, (err) =>
            err ? fail(new Error("Could not change Run on start.")) : done(),
          ),
        ),
    };
  }
}

const env: Env = {
  ZB_KV: fileKv() as unknown as KVNamespace,
  ZB_DEBUG: process.env.ZB_DEBUG ?? "1",
  ZB_HOST: "local",
  ZB_LAN_URLS: lanAddresses().map((ip) => `http://${ip}:${PORT}`).join(","),
};

const server = http.createServer(async (req, res) => {
  try {
    // Behind "tailscale serve" (or another local proxy) keep the address the
    // device really used, so redirects and cookies match it.
    const fwdHost = String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
    const fwdProto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
    const host = fwdHost || req.headers.host || `localhost:${PORT}`;
    const scheme = fwdProto === "https" ? "https" : "http";
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || k === "x-zb-admin" || k === "x-zb-client") continue;
      for (const value of Array.isArray(v) ? v : [v]) headers.append(k, value);
    }
    // The setup page has no password in local mode: it only opens for requests
    // made directly on this computer (not through Tailscale or another proxy).
    const remote = req.socket.remoteAddress ?? "";
    const direct = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote);
    const proxied = Boolean(req.headers["x-forwarded-for"] || req.headers["forwarded"] || req.headers["tailscale-user-login"]);
    if (direct && !proxied) headers.set("x-zb-admin", "1");
    // Who is asking, for blocking repeated wrong passwords. Behind "tailscale
    // serve" (a local proxy) the real device is in X-Forwarded-For.
    const forwardedFor = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    headers.set("x-zb-client", direct && forwardedFor ? forwardedFor : remote || "unknown");
    const method = req.method ?? "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const request = new Request(`${scheme}://${host}${req.url ?? "/"}`, {
      method,
      headers,
      body: hasBody ? (Readable.toWeb(req) as unknown as ReadableStream) : undefined,
      duplex: "half",
    } as RequestInit);

    const response = await worker.fetch(request, env);

    const out: Record<string, string | string[]> = {};
    response.headers.forEach((value, key) => {
      if (key !== "set-cookie") out[key] = value;
    });
    const cookies = response.headers.getSetCookie?.() ?? [];
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(response.status, out);
    if (response.body && method !== "HEAD") {
      Readable.fromWeb(response.body as import("node:stream/web").ReadableStream).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("ZotBridge error");
  }
});

// Large attachments can take minutes to upload: no request timeout.
server.requestTimeout = 0;
server.headersTimeout = 60_000;

server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    console.error(`\nPort ${PORT} is already in use. Is ZotBridge already running in another window?\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, "0.0.0.0", () => {
  const setupUrl = `http://localhost:${PORT}/setup`;
  const lan = lanAddresses();
  console.log("\n  ZotBridge is running (local mode).\n");
  console.log(`  Setup page ........ ${setupUrl}`);
  console.log(`  Zotero on this PC . http://localhost:${PORT}/dav`);
  if (lan.length) console.log(`  iPad / phone ...... http://${lan[0]}:${PORT}/dav   (same Wi-Fi)`);
  for (const ip of lan.slice(1)) console.log(`                      http://${ip}:${PORT}/dav   (other network card)`);
  console.log(`  Settings saved in . ${DATA_DIR}\n`);
  if (process.env.ZB_OPEN !== "0" && process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", setupUrl], { detached: true, stdio: "ignore" }).unref();
  }
});
