// src/node.ts
import http from "node:http";
import os from "node:os";
import { promises as fs2, mkdirSync, createWriteStream as createWriteStream2, existsSync } from "node:fs";
import { join as join2, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Readable as Readable2 } from "node:stream";
import { spawn, execFile } from "node:child_process";

// src/storage/types.ts
function splitPath(path) {
  const i = path.lastIndexOf("/");
  return i < 0 ? { parent: "", name: path } : { parent: path.slice(0, i), name: path.slice(i + 1) };
}
async function bodyToArrayBuffer(body) {
  if (body instanceof ArrayBuffer) return body;
  return await new Response(body).arrayBuffer();
}
var ParentMissingError = class extends Error {
  constructor(path) {
    super(`Parent folder of "${path}" does not exist`);
  }
};

// src/xml.ts
function escapeXml(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}
function unescapeXml(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, "&");
}
function buildMultistatus(items) {
  const parts = items.map(({ href, info }) => {
    const props = [
      info.isDir ? "<D:resourcetype><D:collection/></D:resourcetype>" : "<D:resourcetype/>",
      info.isDir ? "" : `<D:getcontentlength>${info.size}</D:getcontentlength>`,
      `<D:getlastmodified>${info.modified.toUTCString()}</D:getlastmodified>`,
      info.etag ? `<D:getetag>${escapeXml(info.etag)}</D:getetag>` : "",
      info.isDir ? "" : "<D:getcontenttype>application/octet-stream</D:getcontenttype>"
    ].join("");
    return `<D:response><D:href>${escapeXml(href)}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
  });
  return `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">${parts.join("")}</D:multistatus>`;
}
var tag = (name) => new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, "i");
function parseMultistatus(xml) {
  const out = [];
  const responseRe = /<(?:[\w.-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?response>/gi;
  let m;
  while (m = responseRe.exec(xml)) {
    const block = m[1];
    const href = tag("href").exec(block)?.[1]?.trim();
    if (!href) continue;
    const ok = /<(?:[\w.-]+:)?propstat\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?propstat>/gi;
    let props = "";
    let p;
    let sawPropstat = false;
    while (p = ok.exec(block)) {
      sawPropstat = true;
      const status = tag("status").exec(p[1])?.[1] ?? "";
      if (/\s2\d\d\s/.test(` ${status} `)) props += p[1];
    }
    if (!sawPropstat) props = block;
    const resType = tag("resourcetype").exec(props)?.[1] ?? "";
    const isDir = /<(?:[\w.-]+:)?collection\b/i.test(resType) || /<(?:[\w.-]+:)?collection\s*\/>/i.test(props);
    const len = Number(tag("getcontentlength").exec(props)?.[1]?.trim() ?? "0");
    const lm = tag("getlastmodified").exec(props)?.[1]?.trim();
    const etag = tag("getetag").exec(props)?.[1]?.trim();
    const modified = lm ? new Date(unescapeXml(lm)) : /* @__PURE__ */ new Date(0);
    out.push({
      href: unescapeXml(href),
      isDir,
      size: Number.isFinite(len) ? len : 0,
      modified: isNaN(modified.getTime()) ? /* @__PURE__ */ new Date(0) : modified,
      etag: etag ? unescapeXml(etag) : void 0
    });
  }
  return out;
}

// src/dav.ts
var ALLOWED_METHODS = "OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL";
var text = (status, body = "", extra = {}) => new Response(status === 204 || body === "" ? null : body, {
  status,
  headers: { "Content-Type": "text/plain; charset=utf-8", ...extra }
});
function toStoragePath(pathname, prefix) {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  const segments = [];
  for (const raw of rest.split("/")) {
    if (raw === "") continue;
    let seg;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (seg === "." || seg === ".." || seg.includes("/") || seg.includes("\\") || seg.includes("\0")) return null;
    segments.push(seg);
  }
  return segments.join("/");
}
async function handleDav(request, storage, prefix) {
  const url = new URL(request.url);
  const path = toStoragePath(url.pathname, prefix);
  if (path === null) return text(400, "Invalid path");
  const method = request.method.toUpperCase();
  switch (method) {
    case "OPTIONS":
      return new Response(null, {
        status: 200,
        headers: { DAV: "1", Allow: ALLOWED_METHODS, "MS-Author-Via": "DAV", "Content-Length": "0" }
      });
    case "PROPFIND":
      return propfind(request, storage, path, url.pathname);
    case "GET":
    case "HEAD": {
      if (method === "HEAD") {
        const info = await storage.stat(path);
        if (!info) return text(404);
        if (info.isDir) return text(405, "", { Allow: "OPTIONS, PROPFIND, MKCOL" });
        return new Response(null, {
          status: 200,
          headers: { "Content-Length": String(info.size), "Last-Modified": info.modified.toUTCString(), "Cache-Control": "no-store" }
        });
      }
      if (path === "" || url.pathname.endsWith("/")) return text(405, "", { Allow: "OPTIONS, PROPFIND, MKCOL" });
      const file = await storage.read(path);
      if (!file) return text(404, "Not found");
      const headers = {
        "Content-Type": file.contentType || "application/octet-stream",
        "Last-Modified": file.modified.toUTCString(),
        "Cache-Control": "no-store"
      };
      if (file.size) headers["Content-Length"] = String(file.size);
      if (file.etag) headers["ETag"] = file.etag;
      return new Response(file.body, { status: 200, headers });
    }
    case "PUT": {
      if (path === "" || url.pathname.endsWith("/")) return text(405, "Cannot PUT a folder");
      const lengthHeader = request.headers.get("Content-Length");
      const size = lengthHeader !== null && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : null;
      const body = request.body ?? new ArrayBuffer(0);
      try {
        const { created } = await storage.write(path, body, size, request.headers.get("Content-Type") ?? void 0);
        return text(created ? 201 : 204);
      } catch (err) {
        if (err instanceof ParentMissingError) return text(409, "Parent folder does not exist");
        throw err;
      }
    }
    case "DELETE": {
      if (path === "" || url.pathname.endsWith("/")) return text(403, "Deleting folders is disabled");
      if (!/\.(zip|prop|txt)$/i.test(path)) {
        const info = await storage.stat(path);
        if (!info) return text(404, "Not found");
        if (info.isDir) return text(403, "Deleting folders is disabled");
      }
      return await storage.remove(path) ? text(204) : text(404, "Not found");
    }
    case "MKCOL": {
      if (path === "") return text(405, "Root already exists");
      const result = await storage.makeDir(path);
      if (result === "created") return text(201);
      if (result === "exists") return text(405, "Already exists");
      return text(409, "Parent folder does not exist");
    }
    default:
      return text(405, "Method not allowed", { Allow: ALLOWED_METHODS });
  }
}
async function propfind(request, storage, path, requestPath) {
  const depthHeader = (request.headers.get("Depth") ?? "infinity").toLowerCase();
  const depth = depthHeader === "0" ? 0 : 1;
  const wantsFolder = path === "" || requestPath.endsWith("/");
  if (depth === 1 && wantsFolder) {
    const children = await storage.list(path);
    if (!children) return text(404, "Not found");
    const selfHref2 = requestPath;
    const items2 = [{ href: selfHref2, info: { name: "", isDir: true, size: 0, modified: /* @__PURE__ */ new Date() } }];
    for (const child of children) {
      items2.push({ href: selfHref2 + encodeURIComponent(child.name) + (child.isDir ? "/" : ""), info: child });
    }
    return multistatus(items2);
  }
  const info = await storage.stat(path, wantsFolder);
  if (!info) return text(404, "Not found");
  const selfHref = info.isDir && !requestPath.endsWith("/") ? requestPath + "/" : requestPath;
  const items = [{ href: selfHref, info }];
  if (info.isDir && depth === 1) {
    const children = await storage.list(path) ?? [];
    for (const child of children) {
      items.push({
        href: selfHref + encodeURIComponent(child.name) + (child.isDir ? "/" : ""),
        info: child
      });
    }
  }
  return multistatus(items);
}
function multistatus(items) {
  return new Response(buildMultistatus(items), {
    status: 207,
    headers: { "Content-Type": "application/xml; charset=utf-8" }
  });
}

// src/config.ts
var KEY = "config";
var CACHE_MS = 3e4;
var cache = null;
function emptyConfig() {
  return { version: 1, davUser: "zotero" };
}
async function loadConfig(env2, fresh = false) {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const raw = await env2.ZB_KV.get(KEY);
  const value = raw ? { ...emptyConfig(), ...JSON.parse(raw) } : emptyConfig();
  cache = { value, at: Date.now() };
  return value;
}
async function saveConfig(env2, config) {
  config.updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  await env2.ZB_KV.put(KEY, JSON.stringify(config));
  cache = { value: config, at: Date.now() };
}

// src/auth.ts
var enc = new TextEncoder();
function b64url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64url(s) {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function safeEqual(a, b) {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < Math.max(ab.length, bb.length); i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}
function randomPassword(length = 24) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
function randomEasyPassword(length = 5) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}
function randomKey() {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}
var PBKDF2_ITERATIONS = 2e4;
async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64url(bits);
}
async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64url(salt)}$${await pbkdf2(password, salt, PBKDF2_ITERATIONS)}`;
}
async function verifyPassword(password, stored) {
  const [scheme, iter, salt, hash] = stored.split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !hash) return false;
  return safeEqual(await pbkdf2(password, fromB64url(salt), Number(iter)), hash);
}
function checkBasicAuth(header2, user, password) {
  if (!header2 || !header2.toLowerCase().startsWith("basic ")) return false;
  let decoded;
  try {
    decoded = decodeURIComponent(escape(atob(header2.slice(6).trim())));
  } catch {
    return false;
  }
  const i = decoded.indexOf(":");
  if (i < 0) return false;
  return safeEqual(decoded.slice(0, i), user) && safeEqual(decoded.slice(i + 1), password);
}
async function hmac(key, data) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}
var SESSION_HOURS = 12;
var SESSION_COOKIE = "zb_session";
async function makeSession(key) {
  const expires = Date.now() + SESSION_HOURS * 36e5;
  return `${expires}.${await hmac(key, String(expires))}`;
}
async function checkSession(cookieHeader, key) {
  if (!cookieHeader || !key) return false;
  const match = cookieHeader.split(";").map((c) => c.trim()).find((c) => c.startsWith(SESSION_COOKIE + "="));
  if (!match) return false;
  const [expires, sig] = match.slice(SESSION_COOKIE.length + 1).split(".");
  if (!expires || !sig || Number(expires) < Date.now()) return false;
  return safeEqual(sig, await hmac(key, expires));
}

// src/providers.ts
var PROVIDERS = [
  {
    id: "local",
    name: "This computer",
    kind: "local",
    status: "available",
    freeGB: null,
    freeNote: "Free, no account. Uses space on your own disk. Your iPad and phone sync over your home Wi-Fi while this computer is on.",
    help: "Choose a folder on this computer. ZotBridge keeps your Zotero files there (one .zip and one .prop per attachment). The folder is created if it does not exist.",
    situation: "You want your PDFs on your own disk, with no account and no size limit, and this computer is often on.",
    does: "ZotBridge saves each Zotero attachment as files in the folder you choose on this computer. Zotero on this computer uses it directly. Your iPad, phone and other computers fetch the files from this computer over your home Wi-Fi, or from anywhere if you add Tailscale.",
    pros: ["No size limit other than your disk", "No account, nothing leaves your home", "Large PDFs (over 100 MB) are fine", "Fast on the home network"],
    limits: ["This computer must be on, with ZotBridge open", "iPad and phone sync on the home Wi-Fi only, unless you add Tailscale (below)", "Keep your own backup of the folder"],
    checked: "2026-12"
  },
  {
    id: "infinicloud",
    name: "InfiniCLOUD",
    kind: "webdav",
    status: "available",
    freeGB: 20,
    freeNote: "20 GB free, no credit card. Servers in Japan. New sign-ups currently go through a waiting list (Dec 2026).",
    help: 'Create a free account, open My Page, turn on "Apps Connection", then copy your WebDAV Connection URL, Connection ID and Apps Password here.',
    signupUrl: "https://infini-cloud.net/en/",
    urlPlaceholder: "https://xxxx.teracloud.jp/dav/",
    usernameLabel: "Connection ID",
    passwordLabel: "Apps Password",
    situation: "You want an online copy the iPad can reach anywhere, even with this computer off, and your library fits in 20 GB.",
    does: "Zotero's files go to your InfiniCLOUD space. Devices can also connect to InfiniCLOUD directly with its own WebDAV address, which keeps working when this computer is off. They all see the same files.",
    pros: ["20 GB free, the largest free WebDAV space", "Works anywhere, even with your computer off"],
    limits: ["New accounts go through a waiting list", "Another account to create", "Servers in Japan"],
    checked: "2026-12"
  },
  {
    id: "koofr",
    name: "Koofr",
    kind: "webdav",
    status: "available",
    freeGB: 10,
    freeNote: "10 GB free, no credit card. Servers in the EU.",
    help: "Create a free account, then in Preferences > Password > App passwords, generate a password for ZotBridge. Username is your Koofr email.",
    signupUrl: "https://koofr.eu/",
    defaultUrl: "https://app.koofr.net/dav/Koofr",
    usernameLabel: "Koofr email",
    passwordLabel: "App password",
    situation: "You want an online copy the iPad can reach anywhere, even with this computer off, and your library fits in 10 GB.",
    does: "Zotero's files go to your Koofr space. Devices can also connect to Koofr directly with its own WebDAV address, which keeps working when this computer is off. They all see the same files.",
    pros: ["Instant sign-up, no credit card", "Works anywhere, even with your computer off", "Zotero can also connect to it directly"],
    limits: ["10 GB free only", "Another account to create", "Some users report occasional errors"],
    checked: "2026-12"
  },
  {
    id: "webdav",
    name: "Other WebDAV server",
    kind: "webdav",
    status: "available",
    freeGB: null,
    freeNote: "Depends on your server (Nextcloud, NAS, hosting plan...).",
    help: "Enter the WebDAV address of the folder where ZotBridge should keep your Zotero files.",
    urlPlaceholder: "https://example.com/remote.php/dav/files/me/",
    usernameLabel: "Username",
    passwordLabel: "Password",
    situation: "You already have a WebDAV server: Nextcloud, a NAS, a hosting plan.",
    does: "ZotBridge relays Zotero's files to a folder on that server.",
    pros: ["Use a server you already have (Nextcloud, NAS...)"],
    limits: ["Space, speed and reliability depend on that server", "The iPad needs an https address"],
    checked: "2026-12"
  },
  {
    id: "onedrive",
    name: "OneDrive",
    kind: "api",
    status: "coming-soon",
    freeGB: 5,
    freeNote: "5 GB free. 1 TB with a Microsoft 365 Personal or Family plan.",
    help: "Sign in with your Microsoft account and allow ZotBridge to use its own folder.",
    situation: "You already use OneDrive and want your PDFs there.",
    does: "Coming soon: ZotBridge will translate Zotero's requests for OneDrive, so your PDFs land in a ZotBridge folder in your OneDrive.",
    pros: ["Uses space you may already have (1 TB with Microsoft 365)"],
    limits: ["Not available yet"],
    checked: "2026-12"
  },
  {
    id: "gdrive",
    name: "Google Drive",
    kind: "api",
    status: "coming-soon",
    freeGB: 15,
    freeNote: "15 GB free, shared with Gmail and Google Photos.",
    help: "Sign in with your Google account. ZotBridge only sees the files it creates.",
    situation: "You already use Google Drive and want your PDFs there.",
    does: "Coming soon: ZotBridge will translate Zotero's requests for Google Drive. It will only see the files it creates.",
    pros: ["15 GB free"],
    limits: ["Not available yet", "Space shared with Gmail and Google Photos"],
    checked: "2026-12"
  },
  {
    id: "dropbox",
    name: "Dropbox",
    kind: "api",
    status: "coming-soon",
    freeGB: 2,
    freeNote: "2 GB free (Dropbox Basic).",
    help: "Sign in with your Dropbox account. ZotBridge only uses its own app folder.",
    situation: "You already use Dropbox and want your PDFs there.",
    does: "Coming soon: ZotBridge will translate Zotero's requests for Dropbox, inside its own app folder.",
    pros: ["Simple and reliable"],
    limits: ["Not available yet", "Only 2 GB free"],
    checked: "2026-12"
  },
  {
    id: "demo",
    name: "Demo (temporary)",
    kind: "demo",
    status: "available",
    freeGB: null,
    freeNote: "For testing only: files live in memory and disappear when the bridge restarts.",
    help: "Use this only to check that Zotero can talk to ZotBridge. Never keep real files here.",
    situation: "You want to check that Zotero can reach ZotBridge before choosing a real storage.",
    does: "Keeps files in memory only. Everything disappears when ZotBridge restarts.",
    pros: ["Check that Zotero can talk to ZotBridge"],
    limits: ["Files disappear when ZotBridge restarts", "Never use it for real files"],
    checked: "2026-12"
  }
];
function getProvider(id) {
  return PROVIDERS.find((p) => p.id === id);
}

// src/options.ts
var CATEGORIES = [
  {
    id: "online",
    title: "A. Online (like Zotero Storage)",
    subtitle: "Your files live in a free cloud. Every device reaches them anywhere, even when this computer is off."
  },
  {
    id: "local",
    title: "B. Local (a server on your computer)",
    subtitle: "Your files live on your own disk, and this computer serves them to your other devices."
  },
  {
    id: "soon",
    title: "C. Coming soon",
    subtitle: "Not available yet. Hover the status to see why."
  }
];
var SOON_WHY = "These services don't speak WebDAV, so ZotBridge has to translate for them on a server that is always on. The free host that fits best, Cloudflare, accepts at most 100 MB per upload, so PDFs larger than 100 MB would not transfer. Other free hosts don't fit with certainty: Render falls asleep after 15 minutes without use, Deno Deploy limits free accounts without a credit card, and Koyeb, Fly.io, Google Cloud and Oracle ask for a credit card.";
var OPTIONS = [
  {
    id: "koofr",
    category: "online",
    name: "Koofr",
    status: "available",
    statusNote: "Available now. Sign up at koofr.eu in a minute: free, no credit card.",
    line: "Free cloud storage, 10 GB. Free sign-up, no credit card needed.",
    setupTime: "5\u201310 min",
    provider: "koofr",
    situation: "You want your PDFs on every device, anywhere, even with this computer off, and your library fits in 10 GB.",
    does: "Zotero on every device connects to Koofr directly, so they keep syncing when this computer is off. ZotBridge guides you through the setup, step by step.",
    advantages: ["Works anywhere, even with this computer off", "Instant sign-up, no credit card", "No size limit per PDF"],
    limits: ["Create an account (free)", "10 GB max"]
  },
  {
    id: "infinicloud",
    category: "online",
    name: "InfiniCLOUD",
    status: "waiting",
    statusNote: "Because so many people sign up, InfiniCLOUD puts new accounts on a waiting list. You get an email when you can finish creating your account. Existing accounts work normally.",
    line: "Free cloud storage, 20 GB. High demand: new accounts go on a waiting list.",
    setupTime: "5\u201310 min",
    provider: "infinicloud",
    situation: "You want your PDFs on every device, anywhere, even with this computer off, and your library fits in 20 GB.",
    does: "Zotero on every device connects to InfiniCLOUD directly, so they keep syncing when this computer is off. ZotBridge guides you through the setup, step by step.",
    advantages: ["The largest free WebDAV space (20 GB)", "Works anywhere, even with this computer off", "No size limit per PDF"],
    limits: ["Create an account (free), after a waiting list", "20 GB max"]
  },
  {
    id: "webdav",
    category: "online",
    name: "Other WebDAV server",
    status: "available",
    statusNote: "Available now, if you already have a WebDAV server: Nextcloud, a NAS, a hosting plan.",
    line: "A server you already have. Space depends on it.",
    setupTime: "5\u201310 min",
    provider: "webdav",
    situation: "You already have a WebDAV server: Nextcloud, a NAS or a hosting plan.",
    does: "Zotero on every device connects to that server directly. ZotBridge guides you through the setup, step by step.",
    advantages: ["Uses what you already have", "Space limited only by your server"],
    limits: ["Requires your own WebDAV server"]
  },
  {
    id: "local-home",
    category: "local",
    name: "This computer, home only",
    status: "available",
    statusNote: "Easy to set up. Your devices (computers, iPad, phone) sync only on your home Wi-Fi. Away from home they can't get new files.",
    line: "Your own disk, no account. Devices sync on your home Wi-Fi only.",
    setupTime: "10 min",
    provider: "local",
    access: "home",
    situation: "Your devices mostly sync at home, and you want no account and no size limit.",
    does: "ZotBridge keeps a copy of each attachment in a folder on this computer. Your iPad, phone and other computers fetch them over your home Wi-Fi while this computer is on.",
    advantages: ["Easy to set up, nothing else to install", "No account, nothing leaves your home", "No size limit, even for large PDFs"],
    limits: ["Syncs on your home Wi-Fi only", "This computer must be on"]
  },
  {
    id: "local-anywhere",
    category: "local",
    name: "This computer, everywhere",
    status: "available",
    statusNote: "Easy to set up, but syncing away from home needs a third-party app, Tailscale, on every device. This computer must stay on to keep the server running; otherwise files can't be downloaded from outside.",
    line: "Your own disk. Devices sync anywhere with the free Tailscale app.",
    setupTime: "10\u201315 min",
    provider: "local",
    access: "anywhere",
    situation: "You want new PDFs on your iPad anywhere (at work, on the road) while this computer stays on at home.",
    does: "Same as home only, plus Tailscale: a free private, encrypted network between your own devices that gives ZotBridge a secure address working on any network.",
    advantages: ["Works at home and away, with one address", "Encrypted, nothing opened to the internet", "No size limit, even for large PDFs"],
    limits: ["Free Tailscale app on every device", "This computer must be on"]
  },
  ...["OneDrive", "Google Drive", "Dropbox"].map(
    (name) => ({
      id: name.toLowerCase().replace(/\s+/g, ""),
      category: "soon",
      name,
      status: "soon",
      statusNote: SOON_WHY,
      line: name === "OneDrive" ? "5 GB free, 1 TB with Microsoft 365." : name === "Google Drive" ? "15 GB free, shared with Gmail." : "2 GB free.",
      provider: "",
      situation: `You already use ${name} and want your PDFs there.`,
      does: `Not available yet. ZotBridge will translate Zotero's requests for ${name} in a later version.`,
      advantages: [`Uses space you may already have in ${name}`],
      limits: ["Not available yet"]
    })
  )
];
function getOption(id) {
  return OPTIONS.find((o) => o.id === id);
}

// src/version.ts
var VERSION = "1.0.2";

// src/support.ts
var SUPPORT_URL = "https://buymeacoffee.com/charlescollin91";

// src/ui/setup.ts
var STEP_TITLES = ["Choose", "Safety check", "Folder", "This computer", "Other devices", "Finish"];
function isDirect(o) {
  return o?.category === "online";
}
function stepTitles(config) {
  return isDirect(getOption(config.choice)) ? STEP_TITLES.map((t, i) => i === 2 ? "Account" : t) : STEP_TITLES;
}
var ACCOUNT_TICK = 9;
var SAFETY_TICKS = [1, 2, 3, 4];
function ticked(config, n) {
  return (config.checklist ?? []).includes(n);
}
function stepUnlocked(config, n) {
  const option = getOption(config.choice);
  if (n <= 1) return true;
  if (!option || option.status === "soon") return false;
  if (n === 2) return true;
  const safe = config.noMigration || SAFETY_TICKS.every((t) => ticked(config, t));
  if (n === 3) return safe;
  const storageReady = safe && (isDirect(option) ? ticked(config, ACCOUNT_TICK) : config.provider?.id === option.provider);
  if (n === 4) return storageReady;
  if (n === 5) return storageReady && ticked(config, 5);
  return storageReady && ticked(config, 5) && ticked(config, 6) && ticked(config, 7);
}
function currentStep(config) {
  let n = 1;
  while (n < 6 && stepUnlocked(config, n + 1)) n++;
  return n;
}
var STYLE = `
:root{--bg:#F4F3EF;--card:#FFFFFF;--soft:#F7F6F3;--ink:#1B1B1F;--text:#3F3F46;--muted:#5E5E66;--line:#E2E0DA;--line2:#EDEBE6;
--accent:#1E46C7;--accent-soft:#EEF2FF;--ok:#17633A;--ok-bg:#E7F5EC;--ok-dot:#1F8A4C;--warn:#7A4A00;--warn-bg:#FFF1DC;--bad:#8A1C1C;--bad-bg:#FDE7E7;--dark:#1B1B1F;
--adv:#2E7D32;--adv-bg:#EAF7E4;--lim:#B45309;--lim-bg:#FFF3E6}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--card:#1E1E22;--soft:#26262B;--ink:#F2F2F4;--text:#D0D0D6;--muted:#A5A5AE;--line:#34343A;--line2:#2C2C31;
--accent:#8FA8FF;--accent-soft:#232A45;--ok:#7FD6A0;--ok-bg:#1C3326;--warn:#F2C46B;--warn-bg:#3A2F14;--bad:#FF9C9C;--bad-bg:#3D1E1E;--dark:#2A2A30;
--adv:#8EDB8A;--adv-bg:#1E3320;--lim:#F5B26B;--lim-bg:#3A2A17}
.btn:not(.light):not(.ghost){color:#0E1530}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent)}
header.top{background:var(--card);border-bottom:1px solid var(--line)}
.wrap{max-width:1120px;margin:0 auto;padding:14px 28px}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:14px;justify-content:space-between}
.brand{display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--ink)}
.brand b{display:block;font-size:21px}.brand small{color:var(--muted);font-size:12px}
.pill{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:99px;font-size:13px;font-weight:600}
.pill.ok{background:var(--ok-bg);color:var(--ok)}.pill.off{background:var(--soft);color:var(--muted)}.pill.mode{background:var(--accent-soft);color:var(--accent)}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
main{max-width:1120px;margin:0 auto;padding:24px 28px 64px;display:flex;flex-direction:column;gap:24px}
.eyebrow{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
h1{margin:2px 0 0;font-size:28px;line-height:1.2}h2{margin:0;font-size:21px}h3{margin:0;font-size:18px}h4{margin:16px 0 4px;font-size:15px}
.lead{color:var(--text);font-size:16px;margin:6px 0 0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:600 15px system-ui,sans-serif;text-decoration:none;cursor:pointer}
.btn.ghost{background:var(--card);color:var(--ink);border:1px solid var(--line);font-weight:500}
.btn[disabled]{opacity:.45;cursor:not-allowed}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
.help{color:var(--text);font-size:14px;margin:8px 0 0}
.msg{padding:12px 16px;border-radius:12px;font-weight:500;margin:0}.msg.ok{background:var(--ok-bg);color:var(--ok)}.msg.err{background:var(--bad-bg);color:var(--bad)}
label{display:block;font-weight:600;font-size:14px;margin:14px 0 6px}
input[type=text],input[type=password],input[type=url]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:var(--soft);color:var(--ink);font:15px system-ui,sans-serif}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0 12px}
code{font:500 14px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all}
.mini{min-height:34px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:500 13px system-ui,sans-serif;cursor:pointer}
.scroll{overflow-x:auto}
.keep{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 16px}
.switch{position:relative;display:inline-flex;align-items:center;gap:8px;margin:0;cursor:pointer;font-weight:600}
.switch input{position:absolute;opacity:0;width:34px;height:20px;margin:0;cursor:pointer}
.switch .track{width:34px;height:20px;border-radius:99px;background:var(--line);position:relative;transition:background .2s}
.switch .track::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:left .2s}
.switch input:checked+.track{background:var(--ok-dot)}.switch input:checked+.track::after{left:17px}
.switch input:focus-visible+.track{outline:2px solid var(--accent);outline-offset:2px}
.pill.todo{background:var(--warn-bg);color:var(--warn);text-decoration:none;animation:todo 2.4s ease-in-out infinite}
@keyframes todo{0%,100%{box-shadow:0 0 0 0 rgba(214,140,30,0)}50%{box-shadow:0 0 0 5px rgba(214,140,30,.28)}}
@media (prefers-reduced-motion:reduce){.pill.todo{animation:none}}
.pwchange{flex:none}.pwchange[open]{flex-basis:100%}.pwchange summary{display:inline-flex;align-items:center;list-style:none;width:max-content}.pwchange summary::-webkit-details-marker{display:none}.pwchange form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}.pwchange input{flex:1 1 220px;width:auto}
footer{max-width:1120px;margin:0 auto;padding:0 28px 40px;color:var(--muted);font-size:13px}
.progress{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px 14px}
.progress-top{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:14px;font-size:13px;color:var(--muted)}
.progress-top b{color:var(--ink);font-weight:600}
.stepper{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(6,1fr)}
.stepper li{position:relative;display:flex;justify-content:center}
.stepper li:not(:first-child)::before{content:"";position:absolute;top:15px;left:calc(-50% + 22px);right:calc(50% + 22px);height:2px;border-radius:2px;background:var(--line)}
.stepper li.done::before,.stepper li.cur::before{background:var(--ok-dot)}
.stepper a,.stepper .st{display:flex;flex-direction:column;align-items:center;gap:8px;text-decoration:none;color:var(--muted);font-size:13px;font-weight:500;text-align:center;padding:0 4px;border-radius:10px}
.stepper a:hover .n{border-color:var(--accent)}
.stepper a:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
.stepper .n{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;border:2px solid var(--line);background:var(--card);font-size:13px;font-weight:700;color:var(--muted);transition:border-color .15s,box-shadow .15s}
.stepper .done .n{background:var(--ok-dot);border-color:var(--ok-dot);color:#fff}
.stepper .done a{color:var(--text)}
.stepper .cur .n{background:var(--accent);border-color:var(--accent);color:#fff;box-shadow:0 0 0 5px var(--accent-soft)}
.stepper .cur a{color:var(--ink);font-weight:600}
.stepper .locked .st{opacity:.55}
.pbar{height:4px;border-radius:99px;background:var(--line2);overflow:hidden;margin-top:16px}.pbar div{height:100%;background:linear-gradient(90deg,var(--ok-dot),var(--accent));border-radius:99px}
@media (max-width:700px){.stepper .lbl{display:none}.stepper .cur .lbl{display:block;position:absolute;top:42px;white-space:nowrap}.pbar{margin-top:40px}}
.cat{display:flex;flex-direction:column;gap:10px}
.cat h2 small{display:block;font-size:14px;font-weight:400;color:var(--text);margin-top:2px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.opt{display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:12px;background:var(--card);border:1px solid var(--line);color:var(--ink);text-decoration:none;min-height:112px}
.opt:hover{border-color:var(--muted)}.opt.sel{border:2px solid var(--accent);padding:15px}.opt.soon{background:var(--soft);opacity:.75}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.opt .line{font-size:14px;color:var(--text)}.opt .time{display:inline-flex;align-items:center;gap:6px;margin-top:auto;font-size:12px;font-weight:600;color:var(--muted)}
.status{position:relative;display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:4px 10px;border-radius:99px;white-space:nowrap;cursor:help}
.status.available{background:var(--ok-bg);color:var(--ok)}.status.waiting{background:var(--warn-bg);color:var(--warn)}.status.soon{background:var(--line2);color:var(--muted)}
.status .tipbox{display:none;position:absolute;top:30px;right:0;width:300px;white-space:normal;background:#1B1B1F;color:#fff;font-size:13px;font-weight:400;line-height:1.45;padding:10px 12px;border-radius:8px;z-index:9;text-align:left}
.status:hover .tipbox,.status:focus .tipbox{display:block}
.pl{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin:12px 0 0;font-size:14px}
.pl>div{border-radius:12px;padding:12px 14px}.pl ul{margin:6px 0 0;padding-left:18px}.pl li{margin:2px 0}
.adv{background:var(--adv-bg)}.adv b{color:var(--adv)}.lim{background:var(--lim-bg)}.lim b{color:var(--lim)}
.more{margin:10px 0 0;font-size:14px;color:var(--text)}.more summary{cursor:pointer;color:var(--accent);font-weight:600;min-height:32px;display:flex;align-items:center}
.more p{margin:6px 0}
.situation{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:4px 18px}
.situation[open]{padding-bottom:16px}
.cmp{border-collapse:collapse;width:100%;min-width:640px;font-size:13px;margin-top:8px}
.cmp th,.cmp td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line2)}.cmp thead th{color:var(--muted);font-weight:600}
.checks{list-style:none;margin:14px 0 0;padding:0;display:flex;flex-direction:column;gap:10px}
.check{display:flex;gap:14px;align-items:flex-start;padding:14px 16px;border-radius:12px;border:1px solid var(--line);background:var(--card)}
.check.done{border-color:var(--ok-dot)}
.box{flex:none;width:30px;height:30px;margin-top:1px;display:grid;place-items:center;border-radius:7px;border:2px solid var(--muted);background:var(--card);cursor:pointer;padding:0}
.check.done .box{background:var(--ok-dot);border-color:var(--ok-dot)}
.path{display:inline-block;font:13px ui-monospace,Menlo,Consolas,monospace;background:var(--soft);border-radius:6px;padding:4px 8px;margin-top:6px}
.next{display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:space-between;margin-top:18px}
.set{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;padding:12px 0;border-bottom:1px solid var(--line2)}
.set>span:first-child{width:200px;font-size:14px;color:var(--muted)}.set code{flex:1 1 220px}
.proto{font:600 11px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.05em;padding:2px 7px;border-radius:6px;background:var(--line2);color:var(--muted);margin-right:6px}
.info{background:var(--accent-soft);border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5}
.info ul,.info ol{margin:6px 0 0;padding-left:20px}
.warnbox{background:var(--warn-bg);color:var(--warn);border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5}
.usage{display:flex;flex-wrap:wrap;gap:18px;align-items:center;background:var(--soft);border-radius:12px;padding:14px 16px;margin-top:14px}
.big{font-size:24px;font-weight:600}
.meter{height:10px;border-radius:99px;background:var(--line);overflow:hidden;flex:1 1 200px}.meter div{height:100%;background:var(--accent)}
.act{display:flex;align-items:center;gap:14px;padding:9px 0;border-bottom:1px solid var(--line2);font-size:14px;min-width:540px}
.act .f{flex:1;min-width:0;display:flex;flex-direction:column}.act .nm{overflow-wrap:anywhere}.act .k{font-size:12px;color:var(--muted)}
.act .t{width:60px;color:var(--muted)}.act .a{width:110px;font-weight:600}.act code{flex:1;font-size:13px}.act .f code{flex:none}.act .s{width:80px;text-align:right;color:var(--muted)}
.chip{font-size:12px;font-weight:600;padding:3px 9px;border-radius:99px;white-space:nowrap}.chip.okc{background:var(--ok-bg);color:var(--ok)}.chip.badc{background:var(--warn-bg);color:var(--warn)}
`;
var SCRIPT = `
document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){
navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){var t=b.textContent;b.textContent='Copied';setTimeout(function(){b.textContent=t},1500)})})});
document.querySelectorAll('[data-reveal]').forEach(function(b){b.addEventListener('click',function(){
var c=document.getElementById(b.getAttribute('data-reveal'));var shown=c.textContent===c.getAttribute('data-value');
c.textContent=shown?'\u2022\u2022\u2022\u2022\u2022\u2022':c.getAttribute('data-value');b.textContent=shown?'Show':'Hide'})});
document.querySelectorAll('.status').forEach(function(t){t.addEventListener('click',function(e){e.preventDefault()})});
document.querySelectorAll('[data-pick]').forEach(function(b){b.addEventListener('click',function(){
var f=document.getElementById(b.getAttribute('data-pick'));var m=document.getElementById('pick-msg');m.textContent='A folder window opened on this computer. It may be behind this browser.';b.disabled=true;
fetch('/setup/pick-folder',{method:'POST',body:new URLSearchParams({initial:f.value})}).then(function(r){return r.json()}).then(function(j){
if(j.path){f.value=j.path;m.textContent=''}else{m.textContent=j.error||''}}).catch(function(){m.textContent='The folder window could not open. Type or paste the path instead.'}).finally(function(){b.disabled=false})})});
document.querySelectorAll('time[datetime]').forEach(function(t){var d=new Date(t.getAttribute('datetime'));t.textContent=d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})});
`;
var LOGO = `<svg width="46" height="46" viewBox="0 0 34 34" aria-hidden="true"><rect x="1" y="1" width="32" height="32" rx="9" fill="#1B1B1F" stroke="#6B6B75" stroke-opacity=".5"/><path d="M8 21c3-7 15-7 18 0" stroke="#7EA2FF" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M8 21v4M26 21v4M17 15v10" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
var FOLDER_ICON = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>`;
var CLOCK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
var CHECK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;
function page(title, body) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeXml(title)}</title><style>${STYLE}</style></head>
<body>${body}<footer>ZotBridge ${VERSION} \xB7 free file sync for Zotero \xB7 not affiliated with Zotero</footer><script>${SCRIPT}</script></body></html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" }
  });
}
var message = (msg) => msg ? `<p class="msg ${msg.ok ? "ok" : "err"}" role="status">${escapeXml(msg.text)}</p>` : "";
function header(config, host) {
  const chosen = config ? getOption(config.choice) : void 0;
  const right = config ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><a class="pill mode" href="/setup/status" style="text-decoration:none">Status</a>${chosen && config.setupDone ? `<a class="pill ok" href="/setup?step=1" style="text-decoration:none" title="See the setup steps again"><span class="dot"></span>${isDirect(chosen) ? "Set up" : "Running"} \xB7 ${escapeXml(chosen.name)}</a>` : `<a class="pill todo" href="/setup?step=${currentStep(config)}" title="Setup not finished: continue"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="1" fill="currentColor"/><rect x="7" y="1.5" width="3" height="9" rx="1" fill="currentColor"/></svg>Setting up \xB7 continue</a>`}</div>` : "";
  return `<header class="top"><div class="wrap bar"><a class="brand" href="/setup">${LOGO}<span><b>ZotBridge</b><small>Free file sync for Zotero</small></span></a>${right}</div></header>`;
}
function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}
function claimPage(msg) {
  return page(
    "ZotBridge \xB7 First setup",
    `${header(null, null)}<main style="max-width:600px">
<div><div class="eyebrow">First setup</div><h1>Welcome to ZotBridge</h1>
<p class="lead">This ZotBridge is on the internet, so its setup page needs a password. Choose one and keep it in your password manager.</p></div>
<div class="card">${message(msg)}<form method="post" action="/setup/claim">
<label for="p1">Setup password (at least 10 characters)</label><input id="p1" name="password" type="password" minlength="10" required autocomplete="new-password">
<label for="p2">Repeat it</label><input id="p2" name="confirm" type="password" minlength="10" required autocomplete="new-password">
<p style="margin:18px 0 0"><button class="btn" type="submit">Create</button></p></form></div></main>`
  );
}
function loginPage(msg) {
  return page(
    "ZotBridge \xB7 Sign in",
    `${header(null, null)}<main style="max-width:600px"><div><h1>Sign in</h1><p class="lead">Enter your setup password.</p></div>
<div class="card">${message(msg)}<form method="post" action="/setup/login">
<label for="p">Setup password</label><input id="p" name="password" type="password" required autocomplete="current-password">
<p style="margin:18px 0 0"><button class="btn" type="submit">Sign in</button></p></form>
<details class="more"><summary>Forgot your password?</summary>
<p>No email needed. In your Cloudflare dashboard, open <b>Storage &amp; Databases \u203A KV</b>, open the ZotBridge namespace and delete the entry named <code>config</code>. ZotBridge then starts fresh and asks for a new password. Your files stay where they are; you only choose the storage again.</p></details></div></main>`
  );
}
function localOnlyPage() {
  return page(
    "ZotBridge",
    `${header(null, null)}<main style="max-width:600px"><h1>Setup opens on the main computer only</h1>
<p class="lead">For your safety, ZotBridge's setup page only opens on the computer where ZotBridge runs. Other devices only use its sync address in Zotero.</p></main>`
  );
}
function advantagesLimits(adv, lim) {
  const list = (items) => `<ul>${items.map((i) => `<li>${escapeXml(i)}</li>`).join("")}</ul>`;
  return `<div class="pl"><div class="adv"><b>Advantages</b>${list(adv)}</div><div class="lim"><b>Limits</b>${list(lim)}</div></div>`;
}
function learnMore(o) {
  return `<details class="more"><summary>Learn more</summary><p><b>Your situation:</b> ${escapeXml(o.situation)}</p><p><b>What it does:</b> ${escapeXml(o.does)}</p></details>`;
}
var STATUS_LABEL = { available: "Available", waiting: "Waiting list", soon: "Coming soon" };
function statusChip(o) {
  return `<span class="status ${o.status}" tabindex="0" role="note" aria-label="${escapeXml(STATUS_LABEL[o.status] + ". " + o.statusNote)}"><span class="dot"></span>${STATUS_LABEL[o.status]}<span class="tipbox" aria-hidden="true">${escapeXml(o.statusNote)}</span></span>`;
}
function stepper(config, current) {
  const titles = stepTitles(config);
  const reached = config.setupDone ? 6 : currentStep(config) - 1;
  const pct = Math.round(reached / 6 * 100);
  const items = titles.map((t, i) => {
    const n = i + 1;
    const open = stepUnlocked(config, n);
    const done = n < currentStep(config) || n === 6 && Boolean(config.setupDone);
    const cls = n === current ? "cur" : done ? "done" : open ? "" : "locked";
    const mark = done && n !== current ? CHECK : String(n);
    const inner = `<span class="n">${mark}</span><span class="lbl">${escapeXml(t)}</span>`;
    return `<li class="${cls}">${open ? `<a href="/setup?step=${n}"${n === current ? ' aria-current="step"' : ""}>${inner}</a>` : `<span class="st" aria-disabled="true">${inner}</span>`}</li>`;
  }).join("");
  return `<nav class="progress" aria-label="Setup steps"><div class="progress-top"><span>Step <b>${current}</b> of 6 \xB7 ${escapeXml(titles[current - 1])}</span><span>${pct}% done</span></div>
<ol class="stepper">${items}</ol><div class="pbar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Setup progress"><div style="width:${Math.max(pct, 2)}%"></div></div></nav>`;
}
function tickItem(config, n, step, title, body, path, extra = "") {
  const d = ticked(config, n);
  return `<li class="check${d ? " done" : ""}" id="tick-${n}"><form method="post" action="/setup/tick"><input type="hidden" name="n" value="${n}"><input type="hidden" name="step" value="${step}">
<button class="box" type="submit" aria-pressed="${d}" aria-label="${d ? "Mark as not done" : "Mark as done"}: ${escapeXml(title)}">${d ? CHECK : ""}</button></form>
<div style="flex:1;min-width:0"><b>${escapeXml(title)}</b><p class="help" style="margin:4px 0 0">${body}</p>${path ? `<span class="path">${escapeXml(path)}</span>` : ""}${extra}</div></li>`;
}
function nextButton(config, step, label = "Continue") {
  const open = stepUnlocked(config, step + 1);
  return open ? `<a class="btn" href="/setup?step=${step + 1}">${escapeXml(label)}</a>` : `<button class="btn" type="button" disabled>${escapeXml(label)}</button>`;
}
function urlRow(label, proto, value) {
  return `<div class="set"><span>${escapeXml(label)}</span><code><span class="proto">${proto}</span>${escapeXml(value)}</code><button type="button" class="mini" data-copy="${escapeXml(value)}">Copy</button></div>`;
}
function credRows(config, back = "/setup") {
  const pw = config.davPassword ?? "";
  return `<div class="set"><span>Username</span><code>${escapeXml(config.davUser)}</code><button type="button" class="mini" data-copy="${escapeXml(config.davUser)}">Copy</button></div>
<div class="set"><span>Password</span><code id="pw" data-value="${escapeXml(pw)}">\u2022\u2022\u2022\u2022\u2022\u2022</code><button type="button" class="mini" data-reveal="pw">Show</button><button type="button" class="mini" data-copy="${escapeXml(pw)}">Copy</button>
<details class="pwchange"><summary class="mini">Change</summary>
<form method="post" action="/setup/password"><input type="hidden" name="back" value="${escapeXml(back)}">
<input type="text" name="password" minlength="5" autocomplete="off" spellcheck="false" placeholder="New password (5 characters or more)" aria-label="New password">
<button type="submit" class="mini">Save</button>
<span class="help" style="margin:0">Leave empty to get a new random one. Every device that already uses ZotBridge will need the new password.</span></form></details></div>`;
}
function usageLine(p, usage) {
  if (!p) return "";
  const limit = p.freeGB ? p.freeGB * 1024 ** 3 : null;
  const pct = limit && usage ? Math.min(100, Math.max(1, Math.round(usage.bytes / limit * 100))) : null;
  return `<div class="usage"><div><div class="big">${usage ? formatBytes(usage.bytes) : "?"}${limit ? ` <small style="font-size:14px;color:var(--muted)">of ${p.freeGB} GB</small>` : ""}</div>
<div style="font-size:13px;color:var(--muted)">${usage ? `${usage.attachments} attachment${usage.attachments === 1 ? "" : "s"} in ${escapeXml(p.name)}` : "Could not read the storage right now."}</div></div>
${pct !== null ? `<div class="meter" role="img" aria-label="${pct}% used"><div style="width:${pct}%"></div></div>` : ""}<a class="mini" style="display:inline-flex;align-items:center;text-decoration:none" href="">Refresh</a></div>`;
}
function activityBlock(activity) {
  if (!activity.length) return `<p class="help" style="margin:0">Nothing yet. Uploads, downloads and errors appear here when Zotero syncs.</p>`;
  return `<div class="scroll">${activity.map((a) => {
    const okish = a.status < 400;
    const label = a.status === 413 ? "Too large" : okish ? "OK" : `Error ${a.status}`;
    return `<div class="act"><span class="t"><time datetime="${a.at.toISOString()}">${a.at.toISOString().slice(11, 16)}</time></span><span class="a">${escapeXml(a.action)}</span><span class="f">${a.name ? `<span class="nm">${escapeXml(a.name)}</span><code class="k">${escapeXml(a.file)}</code>` : `<code>${escapeXml(a.file)}</code>`}</span><span class="s">${a.bytes !== null ? formatBytes(a.bytes) : ""}</span><span class="chip ${okish ? "okc" : "badc"}">${label}</span></div>`;
  }).join("")}</div>`;
}
function situationBlock() {
  const rows = [
    ["Koofr", "10 GB", "No", "Yes", "None", "5\u201310 min"],
    ["InfiniCLOUD (waiting list)", "20 GB", "No", "Yes", "None", "5\u201310 min"],
    ["This computer, home only", "Your disk", "Yes", "No", "None", "10 min"],
    ["This computer, everywhere (Tailscale)", "Your disk", "Yes", "Yes", "None", "10\u201315 min"],
    ["OneDrive, Google Drive, Dropbox", "5 / 15 / 2 GB", "Coming soon", "Coming soon", "100 MB online", "Coming soon"]
  ];
  const table = `<div class="scroll"><table class="cmp"><thead><tr><th>Option</th><th>Free space</th><th>Main computer must be on</th><th>Works away from home</th><th>Limit per PDF</th><th>Setup time</th></tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => i === 0 ? `<th scope="row">${escapeXml(c)}</th>` : `<td>${escapeXml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  return `<details class="more situation"><summary>Learn more: how Zotero syncs files, and which option to pick</summary>
<h4>The situation</h4>
<p>Zotero syncs your references, notes and annotations through zotero.org, for free. For attachment files (PDFs) it accepts only two things: its paid Zotero Storage, or a <b>WebDAV</b> server. WebDAV is the only free way, and it is what ZotBridge gives Zotero.</p>
<h4>The perfect option does not exist yet</h4>
<p>It would be free, unlimited, reachable from anywhere, working with your computer off, with no extra account and no size limit. Today every option gives up at least one of these:</p>${table}
<h4>About OneDrive, Google Drive and Dropbox</h4>
<p>They don't speak WebDAV, so Zotero can't use them directly; ZotBridge will translate for them later. <b>Never put Zotero's own data folder</b> (the one holding zotero.sqlite) in OneDrive, Google Drive or Dropbox: they write over the database while Zotero is open and can corrupt your library. ZotBridge's own file folder only holds finished files, so syncing it with those apps as a backup is safe.</p>
</details>`;
}
function step1(s, lookAt) {
  const { config, host } = s;
  const selected = getOption(lookAt ?? config.choice);
  const cats = CATEGORIES.map((c) => {
    const opts = OPTIONS.filter((o) => o.category === c.id);
    const unavailable = c.id === "local" && !host.local;
    return `<section class="cat"><h2>${escapeXml(c.title)}<small>${escapeXml(unavailable ? "Available when ZotBridge runs on your own computer (local mode)." : c.subtitle)}</small></h2>
<div class="grid">${opts.map(
      (o) => `<a class="opt${o.id === selected?.id ? " sel" : ""}${o.status === "soon" || unavailable ? " soon" : ""}" href="/setup?step=1&amp;o=${o.id}#details">
<span class="row"><b style="font-size:16px">${escapeXml(o.name)}</b>${statusChip(o)}</span><span class="line">${escapeXml(o.line)}</span>${o.setupTime ? `<span class="time">${CLOCK}Setup: ${escapeXml(o.setupTime)}</span>` : ""}</a>`
    ).join("")}</div></section>`;
  }).join("");
  const blocked = selected && (selected.status === "soon" || selected.category === "local" && !host.local);
  const details = selected ? `<div class="card" id="details"><div class="row"><h2>${escapeXml(selected.name)}</h2>${statusChip(selected)}</div>${selected.setupTime ? `<p class="help" style="display:flex;align-items:center;gap:6px;margin:6px 0 0">${CLOCK}Setup time: about ${escapeXml(selected.setupTime)}</p>` : ""}${learnMore(selected)}${advantagesLimits(selected.advantages, selected.limits)}
<div class="next"><span class="help" style="margin:0">${config.choice === selected.id ? "This is your current choice." : ""}</span>${blocked ? `<button class="btn" type="button" disabled>Not available yet</button>` : `<form method="post" action="/setup/choose"><input type="hidden" name="o" value="${selected.id}"><button class="btn" type="submit">Continue with ${escapeXml(selected.name)}</button></form>`}</div></div>` : `<div class="card" id="details"><p class="help" style="margin:0">Pick an option above to see its advantages and limits.</p></div>`;
  return `<div><h1>Where should your Zotero files go?</h1>
<p class="lead">Pick one option. Hover a status to see what it means.</p></div>
${situationBlock()}${cats}${details}`;
}
function subSteps(items, type = "a") {
  return `<ol type="${type}" class="help" style="margin:8px 0 0;padding-left:22px;line-height:1.6">${items.map((i) => `<li style="margin:0 0 8px">${i}</li>`).join("")}</ol>`;
}
function step2(s) {
  const { config } = s;
  const winPath = "%USERPROFILE%\\Zotero";
  return `<div><h1>Safety check</h1>
<ul class="lead" style="padding-left:22px;margin:6px 0 0"><li>Before doing anything, let's make sure no PDF can be lost.</li><li>Tick each step when done.</li></ul></div>
<div class="info"><b>Only your attached files need care</b> (PDFs, EPUBs, snapshots). Everything else in Zotero (references, notes, annotations, tags, collections) syncs through your free zotero.org account and stays safe.</div>
<div class="card">
<form method="post" action="/setup/nomigration"><label style="display:flex;gap:10px;align-items:center;margin:0;font-weight:500"><input type="checkbox" name="on" value="1" ${config.noMigration ? "checked" : ""} onchange="this.form.submit()" style="width:20px;height:20px"> I don't use Zotero's cloud storage feature (skip these steps)</label><noscript><button class="mini" type="submit">Apply</button></noscript></form>
${config.noMigration ? `<p class="help">Steps skipped. Your references, notes and annotations are not affected either way.</p>` : `<ol class="checks">
${tickItem(config, 1, 2, "1. Check your other devices", "A PDF added on an iPad, a phone or another computer reaches this computer through Zotero Storage. Sync each device once so nothing stays behind. No need to download files on them.", void 0, subSteps([
    `<b>On each other device</b> (iPad, phone, other computer): open Zotero and let it sync until it stops.`,
    `<b>Leave their settings as they are</b> for now. You switch them in step 5.`
  ]))}
${tickItem(config, 2, 2, "2. Download every PDF on this computer", "This computer sends every file to your new storage, so it must have them all first.", void 0, subSteps([
    `<b>Open Zotero</b>, then:<br><span class="path">Edit \u203A Settings \u203A Account \u203A File Syncing \u203A Download files: at sync time</span>`,
    `<b>Click the sync button</b> (round arrows, top right of Zotero) and <b>wait until it stops turning.</b>`
  ]))}
${tickItem(config, 3, 2, "3. Back up your Zotero data folder", "Now that every PDF is on this computer, this copy holds your whole library. If anything goes wrong, it brings everything back.", void 0, subSteps([
    `<b>Find the folder.</b> Open Zotero, then:<br><span class="path">Edit \u203A Settings \u203A Advanced \u203A Files and Folders \u203A Show Data Directory</span>
<div style="margin-top:6px">Usually <code class="path" style="margin:0">${winPath}</code> <button type="button" class="mini" data-copy="${winPath}">Copy</button> on Windows (paste it in the File Explorer address bar), <code>~/Zotero</code> on Mac.</div>`,
    `<b>Close Zotero</b>, so nothing changes while you copy.`,
    `<b>Copy the whole folder</b> (not only zotero.sqlite) to another place as a backup: another drive, an external disk or a USB key.`
  ]))}
${tickItem(config, 4, 2, "4. Know that group libraries stay on Zotero Storage", "WebDAV covers My Library only. PDFs in group libraries keep using Zotero Storage.")}
</ol>`}
<div class="next"><span></span>${nextButton(config, 2)}</div></div>
<div class="warnbox"><b>Regarding OneDrive, Dropbox or Google Drive:</b> never move Zotero's own data folder into them. They can corrupt its database. Your references and annotations always stay safe on zotero.org.</div>`;
}
function storageForm(o, p, config) {
  const hidden = `<input type="hidden" name="id" value="${p.id}">`;
  if (p.kind === "local") {
    const current2 = config.provider?.id === "local" ? config.provider.folder : "";
    return `<p class="help" style="margin-top:0">Pick a disk with enough free space for your library. The folder is created if it doesn't exist.</p>
<div class="info" style="margin-top:12px"><b>Why a second copy?</b> Zotero Storage also keeps its own copy of every file, on Zotero's servers. With this option, that copy lives in this folder instead (one .zip per attachment), separate from Zotero's data folder. It is not a new library, and it doubles as a backup.</div>
<form method="post" action="/setup/provider">${hidden}
<label for="f">Folder on this computer</label>
<div style="display:flex;gap:8px"><input id="f" name="folder" type="text" required value="${escapeXml(current2 ?? "")}" placeholder="F:\\ZoteroFiles" style="flex:1">
<button type="button" class="btn ghost" data-pick="f" title="Browse folders" aria-label="Browse folders on this computer" style="padding:0 14px">${FOLDER_ICON}</button></div>
<p class="help" id="pick-msg" role="status" style="min-height:1.5em"></p>
<p style="margin:16px 0 0"><button class="btn" type="submit">Save and test</button></p></form>`;
  }
  const current = config.provider?.id === p.id ? config.provider.webdav : void 0;
  const signup = p.signupUrl ? ` <a href="${escapeXml(p.signupUrl)}" target="_blank" rel="noopener">Create a free account</a>.` : "";
  return `<p class="help">${escapeXml(p.help)}${signup}</p>
<form method="post" action="/setup/provider">${hidden}
<label for="u">WebDAV address</label><input id="u" name="url" type="url" required value="${escapeXml(current?.url ?? p.defaultUrl ?? "")}" placeholder="${escapeXml(p.urlPlaceholder ?? "")}">
<div class="two"><div><label for="n">${escapeXml(p.usernameLabel ?? "Username")}</label><input id="n" name="username" type="text" required autocomplete="off" value="${escapeXml(current?.username ?? "")}"></div>
<div><label for="w">${escapeXml(p.passwordLabel ?? "Password")}</label><input id="w" name="password" type="password" ${current ? "" : "required"} autocomplete="off" placeholder="${current ? "Unchanged" : ""}"></div></div>
<p style="margin:16px 0 0"><button class="btn" type="submit">Save and test</button></p></form>`;
}
function directGuide(o) {
  if (o.id === "koofr") {
    return {
      account: [
        `<b>Create a free account</b> at <a href="https://koofr.eu/" target="_blank" rel="noopener">koofr.eu</a>. No credit card.`,
        `<b>Create an app password for Zotero.</b> In Koofr (on the web), click your profile picture, then:<br><span class="path">Preferences \u203A Password \u203A App passwords \u203A Generate new password</span><br>Name it "Zotero" and copy the password it gives you.`
      ],
      tickTitle: "I have my Koofr email and app password",
      address: { value: "app.koofr.net/dav/Koofr" },
      username: "Your Koofr email",
      password: "The app password from step 3 (not your Koofr password)",
      check: `In Koofr (on the web), a folder named "zotero" fills with .zip files, about one per PDF.`
    };
  }
  if (o.id === "infinicloud") {
    return {
      account: [
        `<b>Create a free account</b> at <a href="https://infini-cloud.net/en/" target="_blank" rel="noopener">infini-cloud.net</a>. New accounts may wait on a waiting list.`,
        `<b>Turn on Apps Connection.</b> In InfiniCLOUD (on the web):<br><span class="path">My Page \u203A Apps Connection \u203A Turn on Apps Connection \u203A Turn on</span><br>Note the WebDAV Connection URL, the Connection ID and the Apps Password. The Apps Password is shown only once; if you lose it, reissue it and wait a few minutes before using the new one.`
      ],
      tickTitle: "I have my Connection URL, Connection ID and Apps Password",
      address: { text: "Your WebDAV Connection URL, without https:// (like xxxx.teracloud.jp/dav/ or xxxx.infini-cloud.net/dav/)" },
      username: "Your Connection ID (your InfiniCLOUD user ID, case-sensitive)",
      password: "Your Apps Password",
      check: `In InfiniCLOUD (on the web), a folder named "zotero" fills with .zip files, about one per PDF.`
    };
  }
  return {
    account: [`<b>Get from your server</b> (Nextcloud, NAS, hosting): its WebDAV address, a username and a password. On Nextcloud, use an app password (Settings \u203A Security).`],
    tickTitle: "I have my WebDAV address, username and password",
    address: { text: "Your server's WebDAV address, without https://" },
    username: "Your username",
    password: "Your password (or app password)",
    check: `On your server, a folder named "zotero" fills with .zip files, about one per PDF.`
  };
}
function directSettings(g) {
  const addr = g.address.value ? `<div class="set"><span>Address</span><code>${escapeXml(g.address.value)}</code><button type="button" class="mini" data-copy="${escapeXml(g.address.value)}">Copy</button></div>` : `<div class="set"><span>Address</span><code>${escapeXml(g.address.text ?? "")}</code></div>`;
  return `<div class="set"><span>Protocol</span><code>https</code></div>${addr}
<div class="set"><span>Username</span><code>${escapeXml(g.username)}</code></div>
<div class="set"><span>Password</span><code>${escapeXml(g.password)}</code></div>`;
}
function step3Direct(s) {
  const { config } = s;
  const o = getOption(config.choice);
  const g = directGuide(o);
  return `<div><h1>Your ${escapeXml(o.name)} account</h1>
<p class="lead"><b>${escapeXml(o.name)} is where your Zotero files will be kept, like Zotero Storage.</b><br>Zotero connects to it directly: nothing else to install.</p></div>
<div class="card">${subSteps(g.account)}
<ol class="checks">${tickItem(config, ACCOUNT_TICK, 3, g.tickTitle, "You enter them in Zotero in the next step.")}</ol>
<div class="next"><a class="btn ghost" href="/setup?step=1">Change option</a>${nextButton(config, 3)}</div></div>`;
}
function step4Direct(s) {
  const { config } = s;
  const o = getOption(config.choice);
  const g = directGuide(o);
  return `<div><h1>New Zotero storage (${escapeXml(o.name)})</h1></div>
<div class="card">${subSteps([
    `<b>Fill in Zotero's fields.</b> Open Zotero, then:<br><span class="path">Edit \u203A Settings \u203A Account \u203A File Syncing</span>, under <b>Sync attachment files in My Library using</b>, choose <b>WebDAV</b> and enter:${directSettings(g)}`,
    `<b>Click Verify Server.</b> Zotero says the "zotero" folder doesn't exist and offers to create it: accept.`,
    `<b>Click the sync button</b> (round arrows, top right of Zotero) and <b>wait until it stops turning.</b> Zotero sends every PDF once.`
  ], "1")}
<ol class="checks">${tickItem(config, 5, 4, "Check when uploading is done", escapeXml(g.check))}</ol>
<div class="next"><a class="btn ghost" href="/setup?step=3">Back</a>${nextButton(config, 4)}</div></div>`;
}
function step5Direct(s) {
  const { config } = s;
  const o = getOption(config.choice);
  const g = directGuide(o);
  return `<div><h1>Your other devices</h1>
<p class="lead">Give every other device (tablet, phone, laptop, PC\u2026) the same ${escapeXml(o.name)} settings. Never leave one device on Zotero Storage.</p></div>
<div class="card">${directSettings(g)}
${subSteps([
    `<b>On the iPad or phone:</b> open the Zotero app, then:<br><span class="path">Settings \u203A Account \u203A File Syncing \u203A WebDAV</span><br>Enter the settings above and verify.`,
    `<b>On another computer:</b> open Zotero, then:<br><span class="path">Edit \u203A Settings \u203A Account \u203A File Syncing \u203A WebDAV</span><br>Enter the settings above and click Verify Server.`
  ])}
<ol class="checks">
${tickItem(config, 6, 5, "Every other device uses the same storage", "Each iPad, phone and computer has been switched and verified.")}
${tickItem(config, 7, 5, "Final test", "Add a PDF here in Zotero, sync, then open it on the iPad or phone. If it opens, everything works.")}
</ol>
<div class="next"><a class="btn ghost" href="/setup?step=4">Back</a>${nextButton(config, 5)}</div></div>`;
}
function step3(s) {
  const { config } = s;
  const o = getOption(config.choice);
  const p = getProvider(o.provider);
  const ready = config.provider?.id === o.provider;
  return `<div><h1>${o.category === "local" ? "Choose the folder where ZotBridge keeps your files" : `Connect your ${escapeXml(o.name)} account`}</h1>
<p class="lead">Like the Zotero Storage feature, ZotBridge will keep your files in a folder on your computer.</p></div>
<div class="card">${storageForm(o, p, config)}${ready ? `<p class="msg ok" style="margin-top:16px">Connected and tested.</p>` : ""}
<div class="next"><a class="btn ghost" href="/setup?step=1">Change option</a>${nextButton(config, 3)}</div></div>`;
}
function step4(s) {
  const { config, host, usage, activity } = s;
  const p = getProvider(config.provider?.id);
  return `<div><h1>New Zotero storage (WebDAV)</h1>
<p class="lead">ZotBridge is now a small WebDAV server on this computer. Tell Zotero to use it instead of Zotero Storage.</p></div>
<div class="card">${subSteps(
    [
      `<b>Fill in Zotero's fields.</b> Open Zotero, then:<br><span class="path">Edit \u203A Settings \u203A Account \u203A File Syncing</span>, under <b>Sync attachment files in My Library using</b>, choose <b>WebDAV</b> and enter:
${urlRow("Address", host.local ? "http" : "https", `${host.host}/dav`)}${credRows(config, "/setup?step=4")}
<details class="more"><summary>Where do the username and password come from?</summary>
<p>They are made up by ZotBridge, so only your own Zotero can use it. Nobody else on your network can read your files.</p></details>`,
      `<b>Click Verify Server.</b> Zotero says the "zotero" folder doesn't exist and offers to create it: accept.`,
      `<b>Click the sync button</b> (round arrows, top right of Zotero) and <b>wait until it stops turning.</b> Zotero sends every PDF once. The count below grows as files arrive.`
    ],
    "1"
  )}
${usageLine(p, usage)}
<ol class="checks">${tickItem(config, 5, 4, "Check when uploading is done", "Zotero's sync button stopped turning, and the count above matches roughly your number of PDFs.")}</ol>
<div class="next"><a class="btn ghost" href="/setup?step=3">Back</a>${nextButton(config, 4)}</div></div>
<div class="card"><h3>Recent activity</h3><div style="margin-top:10px">${activityBlock(activity)}</div></div>
${keepRunning(host, "/setup?step=4")}`;
}
function keepRunning(host, back) {
  if (!host.local) return "";
  const toggle = host.autostart === void 0 ? "" : `<form method="post" action="/setup/autostart" style="margin:0"><input type="hidden" name="back" value="${escapeXml(back)}">
<label class="switch" title="${host.autostart ? "On" : "Off"}: start ZotBridge when Windows starts"><input type="checkbox" name="on" value="1" role="switch" ${host.autostart ? "checked" : ""} onchange="this.form.submit()" aria-label="Keep ZotBridge running: start it when Windows starts"><span class="track"></span></label>
<noscript><button class="mini" type="submit">Apply</button></noscript></form>`;
  const note = toggle ? "start it with Windows; its icon sits next to the clock" : "it is the server for your other devices";
  return `<div class="info keep">${toggle}<span><b>Keep ZotBridge running</b> <span class="help" style="margin:0">\xB7 ${note}</span></span></div>`;
}
function tailscaleSteps(config) {
  const cmd = "tailscale serve --bg 8787";
  const remote = config.remoteUrl ? config.remoteUrl.replace(/^https:\/\//, "") + "/dav" : null;
  return subSteps(
    [
      `<b>Install Tailscale on this computer:</b> <a href="https://tailscale.com/download" target="_blank" rel="noopener">tailscale.com/download</a> (free for personal, non-commercial use).`,
      `<b>Open the Tailscale app and sign in</b> (with a Google, Microsoft or GitHub account, for example). Its icon appears next to the clock.`,
      `<b>Add this computer to your Tailscale network:</b> when Tailscale asks whether to connect this device, accept. This computer then joins your own private network.`,
      `<b>Open a Command Prompt:</b> press the Windows key, type <b>cmd</b>, then press Enter. (On a Mac: open Terminal.)`,
      `<b>Run these commands:</b>${subSteps([
        `Type or paste <code>${cmd}</code> <button type="button" class="mini" data-copy="${cmd}">Copy</button> and press Enter.`,
        `The first time, it says <i>"Serve is not enabled on your tailnet"</i> with a link. <b>Copy that link into your browser</b>, <b>select both options</b> (Serve and HTTPS) and click <b>Enable</b>. Then come back and run the command again: it shows an address like <code>https://my-pc.tail1234.ts.net</code>.`,
        `Paste that address here:<form method="post" action="/setup/remote" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><input type="text" name="remote" value="${escapeXml(config.remoteUrl ?? "")}" placeholder="https://my-pc.tail1234.ts.net" style="flex:1 1 240px" aria-label="Tailscale address"><button class="btn" type="submit">Save</button></form>`
      ])}`,
      `<b>Change the settings on all your other devices using Zotero</b> (iPad, phone, other computer):${remote ? subSteps([
        `Install Tailscale, sign in with the <b>same account</b> and accept to connect the device. Keep it connected.`,
        `In Zotero: on iPad and phone, open the Zotero app \u203A Settings \u203A Account \u203A File Syncing; on a computer, Edit \u203A Settings \u203A Account \u203A File Syncing. Choose <b>WebDAV</b> and enter:${urlRow("Address", "https", remote)}${credRows(config, "/setup?step=5")}`
      ]) : `<p class="help" style="margin:4px 0 0">Save the address above first: the settings for your devices appear here.</p>`}`
    ],
    "1"
  );
}
function step5(s) {
  const { config, host } = s;
  const o = getOption(config.choice);
  const lan = host.lanUrls.map((u) => u.replace(/^https?:\/\//, "") + "/dav");
  let how = "";
  if (o.category === "local" && o.access === "home") {
    how = lan.length ? `${urlRow("Address (home Wi-Fi)", "http", lan[0])}${lan.slice(1).map((u) => urlRow("Other network card", "http", u)).join("")}${credRows(config, "/setup?step=5")}
<div class="info" style="margin-top:14px"><b>On the iPad or phone</b> (open the Zotero app \u203A Settings \u203A Account \u203A File Syncing \u203A WebDAV): choose <b>http</b>, enter the address above, the username and the password. When iOS asks to let Zotero find devices on your local network, tap <b>Allow</b>.<br><b>On another computer at home:</b> same settings in Zotero \u203A Edit \u203A Settings \u203A Account.</div>` : `<p class="msg err">No home network address found. Is this computer connected to Wi-Fi or Ethernet?</p>`;
  } else if (o.category === "local" && o.access === "anywhere") {
    how = tailscaleSteps(config);
  } else if (config.provider?.webdav) {
    const direct = config.provider.webdav.url.replace(/^https?:\/\//, "");
    how = `<p class="help" style="margin-top:0">Your other devices can connect to ${escapeXml(o.name)} <b>directly</b>. That way they keep syncing even when this computer is off, and they see the same files.</p>
${urlRow(`Address (${o.name} directly)`, config.provider.webdav.url.startsWith("http:") ? "http" : "https", direct)}
<div class="set"><span>Username and password</span><code>Your ${escapeXml(o.name)} login (${escapeXml(config.provider.webdav.username)}) and the app password you used in step 3</code></div>
<div class="info" style="margin-top:14px">On the iPad or phone: open the Zotero app \u203A Settings \u203A Account \u203A File Syncing \u203A WebDAV. On another computer: open Zotero \u203A Edit \u203A Settings \u203A Account.</div>`;
  } else {
    how = `${urlRow("Address", "https", `${host.host}/dav`)}${credRows(config, "/setup?step=5")}`;
  }
  return `<div><h1>Your other devices</h1>
<p class="lead">Give every other device (tablet, phone, laptop, PC\u2026) the same storage. Never leave one device on Zotero Storage.</p></div>
<div class="card">${how}
<ol class="checks">
${tickItem(config, 6, 5, "Every other device uses the same storage", "Each iPad, phone and computer has been switched. Zotero verified the server on each one.")}
${tickItem(config, 7, 5, "Final test", "Add a PDF here in Zotero, sync, then open it on the iPad or phone. If it opens, everything works.")}
</ol>
<div class="next"><a class="btn ghost" href="/setup?step=4">Back</a>${nextButton(config, 5)}</div></div>`;
}
function coffee() {
  if (!SUPPORT_URL) return "";
  return `<div class="info" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><span style="font-size:22px" aria-hidden="true">\u2615</span><span style="flex:1 1 240px">If you enjoy ZotBridge, consider buying me a coffee. It keeps the project free for everyone.</span><a class="btn" style="background:#FFDD00;color:#111" href="${escapeXml(SUPPORT_URL)}" target="_blank" rel="noopener">\u2615 Buy me a coffee</a></div>`;
}
function step6(s) {
  const { config, host } = s;
  const canFinish = config.noMigration || ticked(config, 8);
  const o = getOption(config.choice);
  const where = o?.access === "anywhere" ? "wherever you are" : "on your home Wi-Fi";
  const remember = o?.category === "local" ? `<div class="warnbox"><b>Remember:</b> ZotBridge must keep running on this computer, and this computer must be on, so your devices can sync ${where}.</div>${keepRunning(host, "/setup?step=6")}` : "";
  return `<div><h1>Finish</h1>
<p class="lead">Everything works. ${config.noMigration ? "" : "Only now, stop paying for Zotero Storage."}</p>${isDirect(getOption(config.choice)) ? `<p class="help">Zotero now talks to ${escapeXml(getOption(config.choice).name)} directly: you don't need to keep ZotBridge open.</p>` : ""}</div>
${remember}
<div class="card">${config.noMigration ? "" : `<ol class="checks" style="margin-top:0">${tickItem(config, 8, 6, "Turn off Zotero Storage renewal", "On zotero.org, turn off automatic renewal. Your files stay on Zotero Storage until the plan ends, which is a safety net.", "In your browser: zotero.org \u203A sign in \u203A Settings \u203A Storage")}</ol>`}
<div class="next"><a class="btn ghost" href="/setup?step=5">Back</a><form method="post" action="/setup/finish"><button class="btn" type="submit" ${canFinish ? "" : "disabled"}>Finish</button></form></div></div>
${coffee()}`;
}
function wizardPage(s, step, lookAt) {
  const direct = isDirect(getOption(s.config.choice));
  const body = (direct ? [step1, step2, step3Direct, step4Direct, step5Direct, step6] : [step1, step2, step3, step4, step5, step6])[step - 1];
  const content = step === 1 ? step1(s, lookAt) : body(s);
  return page(`ZotBridge \xB7 ${stepTitles(s.config)[step - 1]}`, `${header(s.config, s.host)}<main>${stepper(s.config, step)}${message(s.msg)}${content}</main>`);
}
function timeAgo(d) {
  const min = Math.round((Date.now() - d.getTime()) / 6e4);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
function statusRow(label, value) {
  return `<div class="set"><span>${escapeXml(label)}</span><div style="flex:1 1 260px">${value}</div></div>`;
}
function statusPage(s) {
  const { config, host, usage, activity } = s;
  const o = getOption(config.choice);
  const p = getProvider(config.provider?.id);
  const direct = isDirect(o);
  const step = currentStep(config);
  const last = activity[0];
  const warnings = [];
  const rows = [];
  rows.push(
    statusRow(
      "State",
      direct ? `<span class="chip okc">Not needed</span> Zotero talks to ${escapeXml(o.name)} directly. You can close ZotBridge.` : config.provider ? `<span class="chip okc">Running</span>${s.startedAt ? ` since <time datetime="${s.startedAt.toISOString()}">${s.startedAt.toISOString().slice(11, 16)}</time>` : ""}` : `<span class="chip badc">No storage yet</span>`
    )
  );
  rows.push(statusRow("Sync method used", o ? `<b>${escapeXml(o.name)}</b>` : `Nothing chosen yet`));
  if (!direct && p?.kind === "local" && config.provider?.folder) {
    rows.push(statusRow("Folder", `<code>${escapeXml(config.provider.folder)}</code>${s.diskFree != null ? ` <span class="help" style="margin:0">\xB7 ${formatBytes(s.diskFree)} free on this disk</span>` : ""}`));
    if (s.diskFree != null && s.diskFree < 2 * 1024 ** 3) warnings.push("Less than 2 GB free on the disk of your files folder.");
  }
  if (!direct && config.provider) {
    rows.push(statusRow("Files", usage ? `${formatBytes(usage.bytes)} \xB7 ${usage.attachments} attachment${usage.attachments === 1 ? "" : "s"}` : "Could not read the storage right now."));
    rows.push(statusRow("Last activity", last ? `${escapeXml(last.action)} <time datetime="${last.at.toISOString()}">${last.at.toISOString().slice(11, 16)}</time> (${timeAgo(last.at)})` : "Nothing since ZotBridge started"));
  }
  rows.push(
    statusRow(
      "Setup",
      config.setupDone ? `<span class="chip okc">Finished</span>` : `<span class="chip badc">Not finished</span> <a href="/setup?step=${step}">Continue at step ${step}: ${escapeXml(stepTitles(config)[step - 1])}</a>`
    )
  );
  rows.push(statusRow("Version", `ZotBridge ${VERSION}`));
  if (o?.access === "anywhere" && !config.remoteUrl) warnings.push("Your Tailscale address is not saved yet (step 5): devices away from home can't sync.");
  if (host.local && o?.access === "home" && !host.lanUrls.length) warnings.push("No home network address found. Is this computer connected to Wi-Fi or Ethernet?");
  let settings = "";
  if (direct) {
    settings = `<div class="card"><h3>Zotero settings for a new device</h3><div style="margin-top:6px">${directSettings(directGuide(o))}</div></div>`;
  } else if (config.provider) {
    const lan = host.lanUrls.map((u) => u.replace(/^https?:\/\//, "") + "/dav");
    const remote = config.remoteUrl ? config.remoteUrl.replace(/^https:\/\//, "") + "/dav" : null;
    const addresses = urlRow("Zotero on this computer", host.local ? "http" : "https", `${host.host}/dav`) + (host.local && o?.access === "home" && lan[0] ? urlRow("Your other devices (home Wi-Fi)", "http", lan[0]) : "") + (host.local && o?.access === "anywhere" && remote ? urlRow("Your other devices (Tailscale)", "https", remote) : "");
    settings = `<div class="card"><h3>Zotero settings for your devices</h3><div style="margin-top:6px">${addresses}${credRows(config, "/setup/status")}</div></div>`;
  }
  return page(
    "ZotBridge \xB7 Status",
    `${header(config, host)}<main>${message(s.msg)}
${!direct && host.local ? keepRunning(host, "/setup/status") : ""}
<div class="row" style="flex-wrap:wrap"><div><h1>Status</h1></div>
<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn ghost" href="/setup/status">Refresh</a><a class="btn ghost" href="/setup?step=1">Setup steps</a><form method="post" action="/setup/restart"><button class="btn ghost" type="submit">Change option or storage</button></form></div></div>
${warnings.map((w) => `<div class="warnbox">${escapeXml(w)}</div>`).join("")}
<div class="card">${rows.join("")}</div>
${settings}
${!direct && config.provider ? `<div class="card"><h3>Recent activity</h3><div style="margin-top:10px">${activityBlock(activity)}</div></div>` : ""}
${coffee()}
${host.local ? "" : `<form method="post" action="/setup/logout"><button class="btn ghost" type="submit">Sign out</button></form>`}</main>`
  );
}
var dashboardPage = statusPage;
function notFound() {
  return new Response("Not found", { status: 404 });
}

// src/storage/memory.ts
var MemoryStorage = class {
  files = /* @__PURE__ */ new Map();
  dirs = /* @__PURE__ */ new Map([["", /* @__PURE__ */ new Date()]]);
  async stat(path) {
    const dir = this.dirs.get(path);
    if (dir) return { name: splitPath(path).name, isDir: true, size: 0, modified: dir };
    const file = this.files.get(path);
    if (file) return { name: splitPath(path).name, isDir: false, size: file.data.byteLength, modified: file.modified };
    return null;
  }
  async list(dirPath) {
    if (!this.dirs.has(dirPath)) return null;
    const out = [];
    for (const [p, modified] of this.dirs) {
      if (p !== "" && splitPath(p).parent === dirPath) out.push({ name: splitPath(p).name, isDir: true, size: 0, modified });
    }
    for (const [p, f] of this.files) {
      if (splitPath(p).parent === dirPath) out.push({ name: splitPath(p).name, isDir: false, size: f.data.byteLength, modified: f.modified });
    }
    return out;
  }
  async readTail(path, bytes) {
    const f = this.files.get(path);
    if (!f) return null;
    const all = new Uint8Array(f.data);
    return { data: all.slice(Math.max(0, all.length - bytes)), size: all.length };
  }
  async read(path) {
    const f = this.files.get(path);
    if (!f) return null;
    return { body: f.data.slice(0), size: f.data.byteLength, modified: f.modified, contentType: f.contentType };
  }
  async write(path, body, _size, contentType) {
    if (!this.dirs.has(splitPath(path).parent)) throw new ParentMissingError(path);
    const created = !this.files.has(path);
    this.files.set(path, { data: await bodyToArrayBuffer(body), modified: /* @__PURE__ */ new Date(), contentType });
    return { created };
  }
  async remove(path) {
    return this.files.delete(path);
  }
  async makeDir(path) {
    if (this.dirs.has(path) || this.files.has(path)) return "exists";
    if (!this.dirs.has(splitPath(path).parent)) return "no-parent";
    this.dirs.set(path, /* @__PURE__ */ new Date());
    return "created";
  }
};

// src/storage/webdav.ts
var PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop><D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getetag/></D:prop></D:propfind>';
var WebDavStorage = class {
  constructor(settings, fetchFn = (i, init) => fetch(i, init)) {
    this.fetchFn = fetchFn;
    const url = settings.url.trim().endsWith("/") ? settings.url.trim() : settings.url.trim() + "/";
    this.base = new URL(url);
    this.auth = "Basic " + btoa(unescape(encodeURIComponent(`${settings.username}:${settings.password}`)));
  }
  fetchFn;
  base;
  auth;
  urlFor(path, isDir = false) {
    const encoded = path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
    return new URL(encoded + (isDir && encoded ? "/" : ""), this.base).toString();
  }
  async request(method, url, init = {}) {
    const headers = new Headers(init.headers);
    headers.set("Authorization", this.auth);
    return this.fetchFn(url, { ...init, method, headers, redirect: "follow" });
  }
  async propfind(path, depth) {
    const url = this.urlFor(path, true);
    const res = await this.request("PROPFIND", url, {
      body: PROPFIND_BODY,
      headers: { Depth: depth, "Content-Type": "text/xml; charset=utf-8" }
    });
    if (res.status === 404) return { status: 404, entries: [] };
    if (res.status !== 207) throw new RemoteError("PROPFIND", res.status);
    const parsed = parseMultistatus(await res.text());
    const basePath = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, "");
    const entries2 = parsed.map((r) => {
      const hrefPath = decodeURIComponent(new URL(r.href, url).pathname).replace(/\/+$/, "");
      const isSelf = hrefPath === basePath;
      return {
        name: isSelf ? splitPath(path).name : hrefPath.slice(hrefPath.lastIndexOf("/") + 1),
        isDir: r.isDir,
        size: r.size,
        modified: r.modified,
        etag: r.etag,
        isSelf
      };
    });
    entries2.sort((a, b) => Number(b.isSelf) - Number(a.isSelf));
    return { status: 207, entries: entries2.map(({ isSelf: _s, ...e }) => e) };
  }
  async stat(path, dirHint = false) {
    const res = await this.request("PROPFIND", this.urlFor(path, dirHint || path === ""), {
      body: PROPFIND_BODY,
      headers: { Depth: "0", "Content-Type": "text/xml; charset=utf-8" }
    });
    if (res.status === 404) return null;
    if (res.status !== 207) throw new RemoteError("PROPFIND", res.status);
    const [first] = parseMultistatus(await res.text());
    if (!first) return null;
    return { name: splitPath(path).name, isDir: first.isDir, size: first.size, modified: first.modified, etag: first.etag };
  }
  async list(dirPath) {
    const { status, entries: entries2 } = await this.propfind(dirPath, "1");
    if (status === 404) return null;
    return entries2.slice(1).filter((e) => e.name !== "");
  }
  async read(path) {
    const res = await this.request("GET", this.urlFor(path));
    if (res.status === 404) return null;
    if (!res.ok || !res.body) throw new RemoteError("GET", res.status);
    const lm = res.headers.get("Last-Modified");
    return {
      body: res.body,
      size: Number(res.headers.get("Content-Length") ?? 0),
      modified: lm ? new Date(lm) : /* @__PURE__ */ new Date(),
      contentType: res.headers.get("Content-Type") ?? void 0,
      etag: res.headers.get("ETag") ?? void 0
    };
  }
  async write(path, body, size, contentType) {
    const headers = { "Content-Type": contentType || "application/octet-stream" };
    let payload = body;
    const init = { headers };
    if (body instanceof ReadableStream) {
      const FLS = globalThis.FixedLengthStream;
      if (size != null && FLS) {
        const fixed = new FLS(size);
        body.pipeTo(fixed.writable).catch(() => {
        });
        payload = fixed.readable;
      } else if (!FLS) {
        payload = await new Response(body).arrayBuffer();
      }
      init.duplex = "half";
    }
    const res = await this.request("PUT", this.urlFor(path), { ...init, body: payload });
    if (res.status === 409) throw new ParentMissingError(path);
    if (res.status === 201) return { created: true };
    if (res.status === 200 || res.status === 204) return { created: false };
    throw new RemoteError("PUT", res.status);
  }
  async remove(path) {
    const res = await this.request("DELETE", this.urlFor(path));
    if (res.status === 404) return false;
    if (res.ok) return true;
    throw new RemoteError("DELETE", res.status);
  }
  async makeDir(path) {
    const res = await this.request("MKCOL", this.urlFor(path, true));
    if (res.status === 201 || res.status === 200) return "created";
    if (res.status === 405) return "exists";
    if (res.status === 409) return "no-parent";
    throw new RemoteError("MKCOL", res.status);
  }
};
var RemoteError = class extends Error {
  constructor(method, status) {
    super(`Remote storage answered HTTP ${status} to ${method}`);
    this.method = method;
    this.status = status;
  }
  method;
  status;
};

// src/activity.ts
var MAX = 15;
var entries = [];
var ACTIONS = { PUT: "Uploaded", GET: "Downloaded", DELETE: "Deleted", MKCOL: "Created folder" };
var names = /* @__PURE__ */ new Map();
function rememberName(path, name) {
  names.set(path.replace(/^\/+/, ""), name);
  for (const e of entries) if (e.file === path.replace(/^\/+/, "")) e.name = name;
}
function knownName(path) {
  return names.get(path.replace(/^\/+/, ""));
}
function recordActivity(request, path, status, ms) {
  const method = request.method.toUpperCase();
  const isAttachment = /\.zip$/i.test(path);
  const interesting = method === "PUT" && isAttachment || method === "GET" && isAttachment && status === 200 || method === "DELETE" && isAttachment && status < 300 || method === "MKCOL" || status >= 500 || status === 413 || status === 409;
  if (!interesting) return null;
  const length = request.headers.get("Content-Length");
  const entry = {
    at: /* @__PURE__ */ new Date(),
    action: ACTIONS[method] ?? method,
    file: path.replace(/^\/+/, ""),
    status,
    ms,
    bytes: method === "PUT" && length && /^\d+$/.test(length) ? Number(length) : null,
    name: knownName(path)
  };
  entries.unshift(entry);
  if (entries.length > MAX) entries.length = MAX;
  return entry;
}
function recentActivity() {
  return entries.slice();
}

// src/zipname.ts
function zipEntryNames(tail, fileSize) {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0 && i >= tail.length - 22 - 65535; i--) {
    if (view.getUint32(i, true) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  let p = cdOffset - (fileSize - tail.length);
  if (p < 0) return null;
  const names2 = [];
  for (let n = 0; n < count && p + 46 <= tail.length; n++) {
    if (view.getUint32(p, true) !== 33639248) return null;
    const flags = view.getUint16(p + 8, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const raw = tail.subarray(p + 46, p + 46 + nameLength);
    names2.push(new TextDecoder(flags & 2048 ? "utf-8" : "latin1").decode(raw));
    p += 46 + nameLength + extraLength + commentLength;
  }
  return names2;
}
function attachmentName(tail, fileSize) {
  const names2 = zipEntryNames(tail, fileSize)?.filter((n) => !n.endsWith("/")) ?? [];
  if (!names2.length) return null;
  const main = names2.find((n) => /\.pdf$/i.test(n)) ?? names2[0];
  const base = main.split("/").pop() ?? main;
  return names2.length > 1 ? `${base} (+${names2.length - 1} more)` : base;
}

// src/index.ts
var DAV_PREFIX = "/dav";
var demoStorage = new MemoryStorage();
var hostStorage = {};
async function storageFor(config) {
  const p = config.provider;
  if (!p) return null;
  if (p.id === "demo") return demoStorage;
  if (p.id === "local") return p.folder && hostStorage.local ? hostStorage.local(p.folder) : null;
  if (p.webdav) return new WebDavStorage(p.webdav);
  return null;
}
var index_default = {
  async fetch(request, env2) {
    const url = new URL(request.url);
    try {
      if (url.pathname === DAV_PREFIX || url.pathname.startsWith(DAV_PREFIX + "/")) {
        const started = Date.now();
        const response = await dav(request, env2);
        const ms = Date.now() - started;
        const entry = recordActivity(request, url.pathname.slice(DAV_PREFIX.length) || "/", response.status, ms);
        if (entry && !entry.name && entry.status < 300 && /\.zip$/i.test(entry.file) && entry.action !== "Deleted") {
          void nameOf(env2, url.pathname).catch(() => void 0);
        }
        if (env2.ZB_DEBUG === "1") {
          const depth = request.headers.get("Depth");
          console.log(`[dav] ${request.method} ${url.pathname}${depth ? ` (Depth ${depth})` : ""} -> ${response.status} in ${ms} ms`);
        }
        return response;
      }
      if (url.pathname === "/") return new Response(null, { status: 302, headers: { Location: "/setup" } });
      if (url.pathname === "/zb/version") {
        return new Response(JSON.stringify({ name: "ZotBridge", version: VERSION }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      }
      if (url.pathname === "/setup" || url.pathname.startsWith("/setup/")) {
        return await setup(request, env2, url);
      }
      return notFound();
    } catch (err) {
      const status = err instanceof RemoteError ? 502 : 500;
      console.error(err);
      return new Response(`ZotBridge error: ${err.message}`, { status, headers: { "Content-Type": "text/plain" } });
    }
  }
};
var failures = /* @__PURE__ */ new Map();
var WINDOW_MS = 15 * 60 * 1e3;
var MAX_FAILURES = 10;
function isBlocked(client) {
  const f = failures.get(client);
  return Boolean(f && f.blockedUntil > Date.now());
}
function noteFailure(client) {
  const now = Date.now();
  let f = failures.get(client);
  if (!f || now - f.first > WINDOW_MS) f = { count: 0, first: now, blockedUntil: 0 };
  f.count++;
  if (f.count >= MAX_FAILURES) f.blockedUntil = now + WINDOW_MS;
  failures.set(client, f);
  if (failures.size > 1e3) failures.clear();
}
async function nameOf(env2, pathname) {
  const storage = await storageFor(await loadConfig(env2));
  const path = toStoragePath(pathname, DAV_PREFIX);
  if (!storage?.readTail || !path) return;
  const tail = await storage.readTail(path, 64 * 1024);
  const name = tail && attachmentName(tail.data, tail.size);
  if (name) rememberName(pathname.slice(DAV_PREFIX.length), name);
}
async function dav(request, env2) {
  if (request.method === "OPTIONS") return handleDav(request, new MemoryStorage(), DAV_PREFIX);
  const config = await loadConfig(env2);
  const client = request.headers.get("x-zb-client") ?? request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (isBlocked(client)) {
    return new Response("Too many wrong passwords. Try again in 15 minutes.", { status: 429, headers: { "Retry-After": "900" } });
  }
  const auth = request.headers.get("Authorization");
  if (!config.davPassword || !checkBasicAuth(auth, config.davUser, config.davPassword)) {
    if (auth) noteFailure(client);
    return new Response("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="ZotBridge", charset="UTF-8"', "Content-Type": "text/plain" }
    });
  }
  failures.delete(client);
  const storage = await storageFor(config);
  if (!storage) return new Response("No storage configured yet. Open /setup.", { status: 503 });
  return handleDav(request, storage, DAV_PREFIX);
}
function redirect(path, cookie) {
  const headers = new Headers({ Location: path });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}
var sessionCookie = (url, value, maxAge = 12 * 3600) => `${SESSION_COOKIE}=${value}; Path=/setup; HttpOnly;${url.protocol === "https:" ? " Secure;" : ""} SameSite=Strict; Max-Age=${maxAge}`;
function hostInfo(env2, url) {
  return {
    host: url.host,
    local: env2.ZB_HOST === "local",
    https: url.protocol === "https:",
    lanUrls: (env2.ZB_LAN_URLS ?? "").split(",").filter(Boolean),
    autostart: env2.ZB_HOST === "local" && hostStorage.autostart ? hostStorage.autostart.get() : void 0
  };
}
function originAllowed(request, url, strict) {
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null") return !strict;
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const allowed = /* @__PURE__ */ new Set([url.host, request.headers.get("Host") ?? ""]);
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
  return allowed.has(originHost) || loopback.test(originHost) && [...allowed].some((h) => loopback.test(h));
}
var startedAt = /* @__PURE__ */ new Date();
async function state(env2, config, host, msg) {
  const folder = config.provider?.id === "local" ? config.provider.folder : void 0;
  const diskFree = folder && hostStorage.diskFree ? await hostStorage.diskFree(folder).catch(() => null) : null;
  return { config, host, usage: await usageOf(config), activity: recentActivity(), msg, startedAt, diskFree };
}
async function setup(request, env2, url) {
  const config = await loadConfig(env2, true);
  const host = hostInfo(env2, url);
  if (host.local) {
    if (request.headers.get("x-zb-admin") !== "1") return localOnlyPage();
    if (request.method === "POST" && !originAllowed(request, url, true)) return new Response("Bad origin", { status: 403 });
    if (!config.davPassword || !config.sessionKey) {
      config.davPassword ??= randomEasyPassword();
      config.sessionKey ??= randomKey();
      await saveConfig(env2, config);
    }
  } else {
    if (request.method === "POST" && !originAllowed(request, url, false)) {
      return new Response(`Bad origin: the form came from "${request.headers.get("Origin")}" but this page is "${url.origin}".`, { status: 403 });
    }
    if (!config.adminHash) {
      if (url.pathname === "/setup/claim" && request.method === "POST") {
        const form = await request.formData();
        const password = String(form.get("password") ?? "");
        if (password.length < 10) return claimPage({ ok: false, text: "Use at least 10 characters." });
        if (password !== String(form.get("confirm") ?? "")) return claimPage({ ok: false, text: "The two passwords differ." });
        config.adminHash = await hashPassword(password);
        config.sessionKey = randomKey();
        config.davPassword = randomPassword();
        await saveConfig(env2, config);
        return redirect("/setup", sessionCookie(url, await makeSession(config.sessionKey)));
      }
      return claimPage();
    }
    if (url.pathname === "/setup/login" && request.method === "POST") {
      const form = await request.formData();
      if (!await verifyPassword(String(form.get("password") ?? ""), config.adminHash)) {
        return loginPage({ ok: false, text: "Wrong password." });
      }
      return redirect("/setup", sessionCookie(url, await makeSession(config.sessionKey)));
    }
    if (!await checkSession(request.headers.get("Cookie"), config.sessionKey)) return loginPage();
  }
  if (request.method === "POST") return setupAction(request, env2, url, config, host);
  if (url.pathname === "/setup/status") return statusPage(await state(env2, config, host));
  if (url.pathname !== "/setup") return redirect("/setup");
  const stepParam = Number(url.searchParams.get("step"));
  let msg;
  if (url.searchParams.get("tested") === "1" && config.provider) {
    const where = config.provider.folder ?? getProvider(config.provider.id)?.name ?? "the storage";
    msg = { ok: true, text: `Test passed: ZotBridge correctly wrote, read and deleted a test file in ${where}. Your files will be kept there.` };
  }
  if (url.searchParams.get("newpw") === "1") {
    msg = { ok: true, text: "Password changed. Enter the new one in Zotero on every device that already uses ZotBridge." };
  }
  if (config.setupDone && !stepParam) return dashboardPage(await state(env2, config, host, msg));
  const step = stepParam >= 1 && stepParam <= 6 && stepUnlocked(config, stepParam) ? stepParam : currentStep(config);
  return wizardPage(await state(env2, config, host, msg), step, url.searchParams.get("o") ?? void 0);
}
async function setupAction(request, env2, url, config, host) {
  const form = await request.formData().catch(() => new FormData());
  switch (url.pathname) {
    case "/setup/logout":
      return redirect("/setup", sessionCookie(url, "", 0));
    case "/setup/choose": {
      const option = getOption(String(form.get("o") ?? ""));
      if (!option || option.status === "soon" || option.category === "local" && !host.local) return redirect("/setup?step=1");
      if (config.choice !== option.id) {
        config.choice = option.id;
        config.setupDone = false;
        config.checklist = (config.checklist ?? []).filter((n) => n <= 4);
      }
      await saveConfig(env2, config);
      return redirect("/setup?step=2");
    }
    case "/setup/nomigration":
      config.noMigration = form.get("on") === "1";
      await saveConfig(env2, config);
      return redirect("/setup?step=2");
    case "/setup/tick": {
      const n = Number(form.get("n"));
      const step = Number(form.get("step")) || currentStep(config);
      if (n >= 1 && n <= 9) {
        const done = new Set(config.checklist ?? []);
        if (done.has(n)) done.delete(n);
        else done.add(n);
        config.checklist = [...done].sort((a, b) => a - b);
        await saveConfig(env2, config);
      }
      return redirect(`/setup?step=${step}#tick-${n}`);
    }
    case "/setup/provider":
      return saveProvider(form, env2, config, host);
    case "/setup/autostart": {
      const back = String(form.get("back") ?? "/setup");
      const to = back.startsWith("/setup") ? back : "/setup";
      if (!host.local || !hostStorage.autostart) return redirect(to);
      try {
        await hostStorage.autostart.set(form.get("on") === "1");
      } catch (err) {
        return wizardPage(await state(env2, config, host, { ok: false, text: err.message }), currentStep(config));
      }
      return redirect(to);
    }
    case "/setup/pick-folder": {
      const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (!host.local || !hostStorage.pickFolder) return json({ error: "No folder picker here." }, 404);
      try {
        return json({ path: await hostStorage.pickFolder(String(form.get("initial") ?? "")) });
      } catch (err) {
        return json({ error: err.message }, 500);
      }
    }
    case "/setup/remote": {
      const raw = String(form.get("remote") ?? "").trim().replace(/\/+$/, "").replace(/\/dav$/i, "");
      if (raw === "") {
        delete config.remoteUrl;
      } else {
        let parsed = null;
        try {
          parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        } catch {
          parsed = null;
        }
        if (!parsed || parsed.protocol !== "https:") {
          return wizardPage(await state(env2, config, host, { ok: false, text: "Enter the https address Tailscale shows, for example https://my-pc.tail1234.ts.net" }), 5);
        }
        config.remoteUrl = parsed.origin;
      }
      await saveConfig(env2, config);
      return redirect("/setup?step=5");
    }
    case "/setup/finish":
      if (stepUnlocked(config, 6) && (config.noMigration || (config.checklist ?? []).includes(8))) {
        config.setupDone = true;
        await saveConfig(env2, config);
      }
      return redirect("/setup");
    case "/setup/restart":
      config.setupDone = false;
      await saveConfig(env2, config);
      return redirect("/setup?step=1");
    case "/setup/password": {
      const back = String(form.get("back") ?? "/setup");
      const chosen = String(form.get("password") ?? "").trim();
      const min = host.local ? 5 : 12;
      if (chosen && chosen.length < min) {
        const step = Number(new URL(back, url).searchParams.get("step")) || currentStep(config);
        const s = await state(env2, config, host, { ok: false, text: `Use at least ${min} characters for the Zotero password.` });
        return config.setupDone && !back.includes("step=") ? dashboardPage(s) : wizardPage(s, step);
      }
      config.davPassword = chosen || (host.local ? randomEasyPassword() : randomPassword());
      await saveConfig(env2, config);
      return redirect(`${back.startsWith("/setup") ? back : "/setup"}${back.includes("?") ? "&" : "?"}newpw=1`);
    }
  }
  return notFound();
}
async function usageOf(config) {
  try {
    const storage = await storageFor(config);
    if (!storage) return null;
    const files = await storage.list("zotero");
    if (!files) return { bytes: 0, attachments: 0 };
    let bytes = 0;
    let attachments = 0;
    for (const f of files) {
      if (f.isDir) continue;
      bytes += f.size;
      if (f.name.toLowerCase().endsWith(".zip")) attachments++;
    }
    return { bytes, attachments };
  } catch {
    return null;
  }
}
async function saveProvider(form, env2, config, host) {
  const id = String(form.get("id") ?? "");
  const provider = getProvider(id);
  const fail = async (text2) => wizardPage(await state(env2, config, host, { ok: false, text: text2 }), 3);
  if (!provider || provider.status !== "available" || provider.kind === "local" && !host.local) {
    return fail("This option is not available here.");
  }
  const next = { ...config };
  if (provider.kind === "demo") {
    next.provider = { id: "demo" };
  } else if (provider.kind === "local") {
    const folder = String(form.get("folder") ?? "").trim();
    if (!/^([a-zA-Z]:[\\/]|\/)/.test(folder)) return fail("Enter the full path of a folder, for example F:\\ZoteroFiles.");
    next.provider = { id: "local", folder };
  } else if (provider.kind === "webdav") {
    const previous = config.provider?.id === id ? config.provider.webdav : void 0;
    const password = String(form.get("password") ?? "") || previous?.password || "";
    next.provider = {
      id,
      webdav: { url: String(form.get("url") ?? "").trim(), username: String(form.get("username") ?? "").trim(), password }
    };
    try {
      new URL(next.provider.webdav.url);
    } catch {
      return fail("That WebDAV address is not valid.");
    }
  }
  let storage;
  try {
    storage = await storageFor(next);
  } catch (err) {
    return fail(`This storage could not be opened: ${err.message}`);
  }
  if (!storage) return fail("This storage could not be opened.");
  const test = await testStorage(storage);
  if (!test.ok) return fail(test.text);
  await saveConfig(env2, next);
  return redirect(stepUnlocked(next, 4) ? "/setup?step=4&tested=1" : "/setup?step=3&tested=1");
}
async function testStorage(storage) {
  const name = "zotbridge-test.txt";
  const payload = `ZotBridge test ${(/* @__PURE__ */ new Date()).toISOString()}`;
  try {
    const root = await storage.stat("", true);
    if (!root) return { ok: false, text: "The storage folder was not found. Check the address." };
    await storage.write(name, new TextEncoder().encode(payload).buffer, payload.length, "text/plain");
    const back = await storage.read(name);
    const content = back ? await new Response(back.body).text() : null;
    await storage.remove(name);
    if (content !== payload) return { ok: false, text: "The test file could not be read back." };
    return { ok: true, text: "Test file written, read and deleted." };
  } catch (err) {
    if (err instanceof RemoteError && err.status === 401) return { ok: false, text: "The storage refused the username or password." };
    return { ok: false, text: `Test failed: ${err.message}` };
  }
}

// src/storage/localfolder.ts
import { promises as fs, createReadStream, createWriteStream } from "node:fs";
import { join, relative, isAbsolute, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
var TEMP_MARK = ".zbtmp-";
var LocalFolderStorage = class {
  constructor(root) {
    this.root = root;
  }
  root;
  /** Create the root folder (and its parents) if it does not exist yet. */
  async ensureRoot() {
    await fs.mkdir(this.root, { recursive: true });
  }
  abs(path) {
    const full = join(this.root, ...path.split("/").filter(Boolean));
    const rel = relative(this.root, full);
    if (rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
      throw new Error("Path escapes the storage folder");
    }
    return full;
  }
  info(name, st) {
    return { name, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, modified: st.mtime };
  }
  async stat(path) {
    try {
      return this.info(splitPath(path).name, await fs.stat(this.abs(path)));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }
  async list(dirPath) {
    let names2;
    try {
      names2 = await fs.readdir(this.abs(dirPath));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    const out = [];
    for (const name of names2) {
      if (name.includes(TEMP_MARK)) continue;
      try {
        out.push(this.info(name, await fs.stat(join(this.abs(dirPath), name))));
      } catch {
      }
    }
    return out;
  }
  async readTail(path, bytes) {
    let handle = null;
    try {
      handle = await fs.open(this.abs(path), "r");
      const { size } = await handle.stat();
      const length = Math.min(bytes, size);
      const data = new Uint8Array(length);
      await handle.read(data, 0, length, size - length);
      return { data, size };
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    } finally {
      await handle?.close();
    }
  }
  async read(path) {
    const full = this.abs(path);
    let st;
    try {
      st = await fs.stat(full);
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    if (st.isDirectory()) return null;
    const body = Readable.toWeb(createReadStream(full));
    return { body, size: st.size, modified: st.mtime };
  }
  async write(path, body, size) {
    const full = this.abs(path);
    const created = await this.stat(path) === null;
    const temp = `${full}${TEMP_MARK}${randomBytes(6).toString("hex")}`;
    try {
      if (body instanceof ArrayBuffer) {
        await fs.writeFile(temp, new Uint8Array(body));
      } else {
        await pipeline(Readable.fromWeb(body), createWriteStream(temp));
      }
      if (size !== null) {
        const written = (await fs.stat(temp)).size;
        if (written !== size) throw new Error(`Upload incomplete: received ${written} of ${size} bytes`);
      }
      await fs.rename(temp, full);
    } catch (err) {
      await fs.rm(temp, { force: true });
      if (isMissing(err)) throw new ParentMissingError(path);
      throw err;
    }
    return { created };
  }
  async remove(path) {
    try {
      await fs.unlink(this.abs(path));
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  }
  async makeDir(path) {
    try {
      await fs.mkdir(this.abs(path));
      return "created";
    } catch (err) {
      const code = err.code;
      if (code === "EEXIST") return "exists";
      if (code === "ENOENT") return "no-parent";
      throw err;
    }
  }
};
function isMissing(err) {
  const code = err?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

// src/node.ts
if (process.argv.includes("--version")) {
  console.log(VERSION);
  process.exit(0);
}
if (process.env.ZB_LOG_FILE) {
  const log = createWriteStream2(process.env.ZB_LOG_FILE, { flags: "a" });
  const write = (...parts) => log.write(`${(/* @__PURE__ */ new Date()).toISOString()} ${parts.map(String).join(" ")}
`);
  console.log = write;
  console.error = write;
}
if (Number(process.versions.node.split(".")[0]) < 20) {
  console.error(`ZotBridge needs Node.js 20 or newer (you have ${process.versions.node}). Get the LTS version at https://nodejs.org`);
  process.exit(1);
}
var PORT = Number(process.env.ZB_PORT ?? 8787);
var DATA_DIR = resolve(process.env.ZB_DATA_DIR ?? join2(process.cwd(), "zotbridge-data"));
var SETTINGS_FILE = join2(DATA_DIR, "settings.json");
function fileKv() {
  mkdirSync(DATA_DIR, { recursive: true });
  let cache2 = null;
  const load = async () => {
    if (cache2) return cache2;
    try {
      cache2 = JSON.parse(await fs2.readFile(SETTINGS_FILE, "utf8"));
    } catch {
      cache2 = {};
    }
    return cache2;
  };
  return {
    async get(key) {
      return (await load())[key] ?? null;
    },
    async put(key, value) {
      const data = await load();
      data[key] = value;
      const temp = SETTINGS_FILE + ".tmp";
      await fs2.writeFile(temp, JSON.stringify(data, null, 2));
      await fs2.rename(temp, SETTINGS_FILE);
    }
  };
}
function lanAddresses() {
  const skip = /virtualbox|vmware|vethernet|wsl|hyper-v|docker|loopback|tailscale|zerotier|bluetooth/i;
  const found = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      const priv = /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      if (!priv) continue;
      const score = (skip.test(name) ? 10 : 0) + (a.address.startsWith("192.168.56.") ? 5 : 0);
      found.push({ ip: a.address, score });
    }
  }
  if (!found.length) {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) found.push({ ip: a.address, score: 20 });
    }
  }
  return found.sort((a, b) => a.score - b.score).map((f) => f.ip);
}
hostStorage.local = async (folder) => {
  const storage = new LocalFolderStorage(folder);
  await storage.ensureRoot();
  return storage;
};
hostStorage.diskFree = async (folder) => {
  let dir = resolve(folder);
  for (; ; ) {
    try {
      const st = await fs2.statfs(dir);
      return st.bavail * st.bsize;
    } catch {
      const parent = dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  }
};
hostStorage.pickFolder = (initial) => new Promise((resolvePick, reject) => {
  const title = "Choose the folder where ZotBridge keeps your files";
  let cmd;
  let args;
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
      "if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }"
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
    const path = raw.length > 3 ? raw.replace(/[\\/]$/, "") : raw;
    if (path) return resolvePick(path);
    if (!err || err.code !== "ENOENT") return resolvePick(null);
    reject(new Error("This computer has no folder picker. Type or paste the folder path instead."));
  });
});
if (process.platform === "win32") {
  const here = process.pkg ? dirname(process.execPath) : dirname(fileURLToPath(import.meta.url));
  const tray = join2(here, "ZotBridge-tray.ps1");
  const link = join2(process.env.APPDATA ?? join2(os.homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "ZotBridge.lnk");
  if (existsSync(tray)) {
    hostStorage.autostart = {
      get: () => existsSync(link),
      set: (on) => new Promise(
        (done, fail) => execFile(
          "powershell.exe",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", tray, "-Autostart", on ? "on" : "off"],
          { windowsHide: true },
          (err) => err ? fail(new Error("Could not change Run on start.")) : done()
        )
      )
    };
  }
}
var env = {
  ZB_KV: fileKv(),
  ZB_DEBUG: process.env.ZB_DEBUG ?? "1",
  ZB_HOST: "local",
  ZB_LAN_URLS: lanAddresses().map((ip) => `http://${ip}:${PORT}`).join(",")
};
var server = http.createServer(async (req, res) => {
  try {
    const fwdHost = String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
    const fwdProto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
    const host = fwdHost || req.headers.host || `localhost:${PORT}`;
    const scheme = fwdProto === "https" ? "https" : "http";
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === void 0 || k === "x-zb-admin" || k === "x-zb-client") continue;
      for (const value of Array.isArray(v) ? v : [v]) headers.append(k, value);
    }
    const remote = req.socket.remoteAddress ?? "";
    const direct = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote);
    const proxied = Boolean(req.headers["x-forwarded-for"] || req.headers["forwarded"] || req.headers["tailscale-user-login"]);
    if (direct && !proxied) headers.set("x-zb-admin", "1");
    const forwardedFor = String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim();
    headers.set("x-zb-client", direct && forwardedFor ? forwardedFor : remote || "unknown");
    const method = req.method ?? "GET";
    const hasBody = method !== "GET" && method !== "HEAD";
    const request = new Request(`${scheme}://${host}${req.url ?? "/"}`, {
      method,
      headers,
      body: hasBody ? Readable2.toWeb(req) : void 0,
      duplex: "half"
    });
    const response = await index_default.fetch(request, env);
    const out = {};
    response.headers.forEach((value, key) => {
      if (key !== "set-cookie") out[key] = value;
    });
    const cookies = response.headers.getSetCookie?.() ?? [];
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(response.status, out);
    if (response.body && method !== "HEAD") {
      Readable2.fromWeb(response.body).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "text/plain" });
    res.end("ZotBridge error");
  }
});
server.requestTimeout = 0;
server.headersTimeout = 6e4;
server.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`
Port ${PORT} is already in use. Is ZotBridge already running in another window?
`);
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
  console.log(`  Settings saved in . ${DATA_DIR}
`);
  if (process.env.ZB_OPEN !== "0" && process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", setupUrl], { detached: true, stdio: "ignore" }).unref();
  }
});
export {
  lanAddresses
};
