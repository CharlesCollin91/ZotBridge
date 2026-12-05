/**
 * ZotBridge entry point.
 *
 * Runs as a Cloudflare Worker (online mode) and, through src/node.ts, on the
 * user's own computer (local mode). Routes:
 *   /dav/...    WebDAV endpoint used by Zotero (HTTP Basic auth)
 *   /setup...   setup pages for the owner (password + session cookie)
 */
import { handleDav, toStoragePath } from "./dav";
import { loadConfig, saveConfig, type Config, type Env } from "./config";
import { checkBasicAuth, checkSession, hashPassword, makeSession, randomEasyPassword, randomKey, randomPassword, SESSION_COOKIE, verifyPassword } from "./auth";
import { getProvider } from "./providers";
import { getOption } from "./options";
import { claimPage, currentStep, dashboardPage, statusPage, localOnlyPage, loginPage, notFound, stepUnlocked, wizardPage, type HostInfo, type Msg, type PageState, type Usage } from "./ui/setup";
import { MemoryStorage } from "./storage/memory";
import { WebDavStorage, RemoteError } from "./storage/webdav";
import type { Storage } from "./storage/types";
import { recordActivity, recentActivity, rememberName } from "./activity";
import { attachmentName } from "./zipname";
import { VERSION } from "./version";

const DAV_PREFIX = "/dav";

// The demo store lives as long as this Worker instance.
const demoStorage = new MemoryStorage();

/**
 * Storage factories only some hosts provide. Local mode (src/node.ts)
 * registers "local", the folder-on-this-computer storage.
 */
export const hostStorage: {
  local?: (folder: string) => Promise<Storage>;
  /** Local mode: open the computer's own folder picker; resolves to the chosen path, or null if cancelled. */
  pickFolder?: (initial: string) => Promise<string | null>;
  /** Local mode on Windows: start ZotBridge when Windows starts. */
  autostart?: { get: () => boolean; set: (on: boolean) => Promise<void> };
  /** Local mode: free space on the disk holding this folder, in bytes. */
  diskFree?: (folder: string) => Promise<number | null>;
} = {};

export async function storageFor(config: Config): Promise<Storage | null> {
  const p = config.provider;
  if (!p) return null;
  if (p.id === "demo") return demoStorage;
  if (p.id === "local") return p.folder && hostStorage.local ? hostStorage.local(p.folder) : null;
  if (p.webdav) return new WebDavStorage(p.webdav);
  return null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname === DAV_PREFIX || url.pathname.startsWith(DAV_PREFIX + "/")) {
        const started = Date.now();
        const response = await dav(request, env);
        const ms = Date.now() - started;
        const entry = recordActivity(request, url.pathname.slice(DAV_PREFIX.length) || "/", response.status, ms);
        // Show the PDF name instead of only the zip's key. Done after answering, so Zotero never waits.
        if (entry && !entry.name && entry.status < 300 && /\.zip$/i.test(entry.file) && entry.action !== "Deleted") {
          void nameOf(env, url.pathname).catch(() => undefined);
        }
        // ZB_DEBUG=1 prints every Zotero request in the terminal.
        if (env.ZB_DEBUG === "1") {
          const depth = request.headers.get("Depth");
          console.log(`[dav] ${request.method} ${url.pathname}${depth ? ` (Depth ${depth})` : ""} -> ${response.status} in ${ms} ms`);
        }
        return response;
      }
      if (url.pathname === "/") return new Response(null, { status: 302, headers: { Location: "/setup" } });
      // Which ZotBridge answers here: lets a newly installed version find an older one still running.
      if (url.pathname === "/zb/version") {
        return new Response(JSON.stringify({ name: "ZotBridge", version: VERSION }), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
      }
      if (url.pathname === "/setup" || url.pathname.startsWith("/setup/")) {
        return await setup(request, env, url);
      }
      return notFound();
    } catch (err) {
      const status = err instanceof RemoteError ? 502 : 500;
      console.error(err);
      return new Response(`ZotBridge error: ${(err as Error).message}`, { status, headers: { "Content-Type": "text/plain" } });
    }
  },
};

/**
 * Wrong Zotero passwords, per device: after 10 within 15 minutes, that device
 * is refused for 15 minutes. This keeps a short password safe from guessing.
 */
const failures = new Map<string, { count: number; first: number; blockedUntil: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

function isBlocked(client: string): boolean {
  const f = failures.get(client);
  return Boolean(f && f.blockedUntil > Date.now());
}

function noteFailure(client: string): void {
  const now = Date.now();
  let f = failures.get(client);
  if (!f || now - f.first > WINDOW_MS) f = { count: 0, first: now, blockedUntil: 0 };
  f.count++;
  if (f.count >= MAX_FAILURES) f.blockedUntil = now + WINDOW_MS;
  failures.set(client, f);
  if (failures.size > 1000) failures.clear(); // never grow without bound
}

/** Read the name of the file inside an attachment's .zip (local folder storage only). */
async function nameOf(env: Env, pathname: string): Promise<void> {
  const storage = await storageFor(await loadConfig(env));
  const path = toStoragePath(pathname, DAV_PREFIX);
  if (!storage?.readTail || !path) return;
  const tail = await storage.readTail(path, 64 * 1024);
  const name = tail && attachmentName(tail.data, tail.size);
  if (name) rememberName(pathname.slice(DAV_PREFIX.length), name);
}

async function dav(request: Request, env: Env): Promise<Response> {
  // OPTIONS is answered without credentials: Zotero probes it first.
  if (request.method === "OPTIONS") return handleDav(request, new MemoryStorage(), DAV_PREFIX);

  const config = await loadConfig(env);
  const client = request.headers.get("x-zb-client") ?? request.headers.get("CF-Connecting-IP") ?? "unknown";
  if (isBlocked(client)) {
    return new Response("Too many wrong passwords. Try again in 15 minutes.", { status: 429, headers: { "Retry-After": "900" } });
  }
  const auth = request.headers.get("Authorization");
  if (!config.davPassword || !checkBasicAuth(auth, config.davUser, config.davPassword)) {
    // Zotero first asks without a password; only count wrong ones.
    if (auth) noteFailure(client);
    return new Response("Authentication required", {
      status: 401,
      headers: { "WWW-Authenticate": 'Basic realm="ZotBridge", charset="UTF-8"', "Content-Type": "text/plain" },
    });
  }
  failures.delete(client);
  const storage = await storageFor(config);
  if (!storage) return new Response("No storage configured yet. Open /setup.", { status: 503 });
  return handleDav(request, storage, DAV_PREFIX);
}

// ---------------------------------------------------------------- setup pages

function redirect(path: string, cookie?: string): Response {
  // Relative redirect: stays on whatever host name the browser used.
  const headers = new Headers({ Location: path });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

// "Secure" only over https: in local mode the iPad reaches the page over plain
// http on the home network, and browsers drop Secure cookies there.
const sessionCookie = (url: URL, value: string, maxAge = 12 * 3600) =>
  `${SESSION_COOKIE}=${value}; Path=/setup; HttpOnly;${url.protocol === "https:" ? " Secure;" : ""} SameSite=Strict; Max-Age=${maxAge}`;

function hostInfo(env: Env, url: URL): HostInfo {
  return {
    host: url.host,
    local: env.ZB_HOST === "local",
    https: url.protocol === "https:",
    lanUrls: (env.ZB_LAN_URLS ?? "").split(",").filter(Boolean),
    autostart: env.ZB_HOST === "local" && hostStorage.autostart ? hostStorage.autostart.get() : undefined,
  };
}

function originAllowed(request: Request, url: URL, strict: boolean): boolean {
  // CSRF protection. Host names only: local tools may rewrite "localhost" to
  // "127.0.0.1". In local mode (no password) the Origin header is required.
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null") return !strict;
  let originHost = "";
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const allowed = new Set([url.host, request.headers.get("Host") ?? ""]);
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
  return allowed.has(originHost) || (loopback.test(originHost) && [...allowed].some((h) => loopback.test(h)));
}

/** When this ZotBridge started (local mode: when the computer or the tray started it). */
const startedAt = new Date();

async function state(env: Env, config: Config, host: HostInfo, msg?: Msg): Promise<PageState> {
  const folder = config.provider?.id === "local" ? config.provider.folder : undefined;
  const diskFree = folder && hostStorage.diskFree ? await hostStorage.diskFree(folder).catch(() => null) : null;
  return { config, host, usage: await usageOf(config), activity: recentActivity(), msg, startedAt, diskFree };
}

async function setup(request: Request, env: Env, url: URL): Promise<Response> {
  const config = await loadConfig(env, true);
  const host = hostInfo(env, url);

  if (host.local) {
    // Local mode: no setup password. The page only opens on the computer that
    // runs ZotBridge (src/node.ts marks direct requests from this computer).
    if (request.headers.get("x-zb-admin") !== "1") return localOnlyPage();
    if (request.method === "POST" && !originAllowed(request, url, true)) return new Response("Bad origin", { status: 403 });
    if (!config.davPassword || !config.sessionKey) {
      config.davPassword ??= randomEasyPassword();
      config.sessionKey ??= randomKey();
      await saveConfig(env, config);
    }
  } else {
    // Online mode: the page is on the internet, so it has a password.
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
        await saveConfig(env, config);
        return redirect("/setup", sessionCookie(url, await makeSession(config.sessionKey)));
      }
      return claimPage();
    }
    if (url.pathname === "/setup/login" && request.method === "POST") {
      const form = await request.formData();
      if (!(await verifyPassword(String(form.get("password") ?? ""), config.adminHash))) {
        return loginPage({ ok: false, text: "Wrong password." });
      }
      return redirect("/setup", sessionCookie(url, await makeSession(config.sessionKey!)));
    }
    if (!(await checkSession(request.headers.get("Cookie"), config.sessionKey))) return loginPage();
  }

  if (request.method === "POST") return setupAction(request, env, url, config, host);

  if (url.pathname === "/setup/status") return statusPage(await state(env, config, host));
  if (url.pathname !== "/setup") return redirect("/setup");
  const stepParam = Number(url.searchParams.get("step"));
  let msg: Msg | undefined;
  if (url.searchParams.get("tested") === "1" && config.provider) {
    const where = config.provider.folder ?? getProvider(config.provider.id)?.name ?? "the storage";
    msg = { ok: true, text: `Test passed: ZotBridge correctly wrote, read and deleted a test file in ${where}. Your files will be kept there.` };
  }
  if (url.searchParams.get("newpw") === "1") {
    msg = { ok: true, text: "Password changed. Enter the new one in Zotero on every device that already uses ZotBridge." };
  }
  if (config.setupDone && !stepParam) return dashboardPage(await state(env, config, host, msg));
  const step = stepParam >= 1 && stepParam <= 6 && stepUnlocked(config, stepParam) ? stepParam : currentStep(config);
  return wizardPage(await state(env, config, host, msg), step, url.searchParams.get("o") ?? undefined);
}

async function setupAction(request: Request, env: Env, url: URL, config: Config, host: HostInfo): Promise<Response> {
  // Buttons without fields may send no body at all.
  const form = await request.formData().catch(() => new FormData());
  switch (url.pathname) {
    case "/setup/logout":
      return redirect("/setup", sessionCookie(url, "", 0));

    case "/setup/choose": {
      const option = getOption(String(form.get("o") ?? ""));
      if (!option || option.status === "soon" || (option.category === "local" && !host.local)) return redirect("/setup?step=1");
      if (config.choice !== option.id) {
        config.choice = option.id;
        config.setupDone = false;
        // A different storage means Zotero must be switched again on every device.
        config.checklist = (config.checklist ?? []).filter((n) => n <= 4);
      }
      await saveConfig(env, config);
      return redirect("/setup?step=2");
    }

    case "/setup/nomigration":
      config.noMigration = form.get("on") === "1";
      await saveConfig(env, config);
      return redirect("/setup?step=2");

    case "/setup/tick": {
      const n = Number(form.get("n"));
      const step = Number(form.get("step")) || currentStep(config);
      if (n >= 1 && n <= 9) {
        const done = new Set(config.checklist ?? []);
        if (done.has(n)) done.delete(n);
        else done.add(n);
        config.checklist = [...done].sort((a, b) => a - b);
        await saveConfig(env, config);
      }
      return redirect(`/setup?step=${step}#tick-${n}`);
    }

    case "/setup/provider":
      return saveProvider(form, env, config, host);

    case "/setup/autostart": {
      const back = String(form.get("back") ?? "/setup");
      const to = back.startsWith("/setup") ? back : "/setup";
      if (!host.local || !hostStorage.autostart) return redirect(to);
      try {
        await hostStorage.autostart.set(form.get("on") === "1");
      } catch (err) {
        return wizardPage(await state(env, config, host, { ok: false, text: (err as Error).message }), currentStep(config));
      }
      return redirect(to);
    }

    case "/setup/pick-folder": {
      // Local mode only: the setup page runs on this computer, so the dialog opens on its screen.
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
      if (!host.local || !hostStorage.pickFolder) return json({ error: "No folder picker here." }, 404);
      try {
        return json({ path: await hostStorage.pickFolder(String(form.get("initial") ?? "")) });
      } catch (err) {
        return json({ error: (err as Error).message }, 500);
      }
    }

    case "/setup/remote": {
      const raw = String(form.get("remote") ?? "").trim().replace(/\/+$/, "").replace(/\/dav$/i, "");
      if (raw === "") {
        delete config.remoteUrl;
      } else {
        let parsed: URL | null = null;
        try {
          parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
        } catch {
          parsed = null;
        }
        if (!parsed || parsed.protocol !== "https:") {
          return wizardPage(await state(env, config, host, { ok: false, text: "Enter the https address Tailscale shows, for example https://my-pc.tail1234.ts.net" }), 5);
        }
        config.remoteUrl = parsed.origin;
      }
      await saveConfig(env, config);
      return redirect("/setup?step=5");
    }

    case "/setup/finish":
      if (stepUnlocked(config, 6) && (config.noMigration || (config.checklist ?? []).includes(8))) {
        config.setupDone = true;
        await saveConfig(env, config);
      }
      return redirect("/setup");

    case "/setup/restart":
      config.setupDone = false;
      await saveConfig(env, config);
      return redirect("/setup?step=1");

    case "/setup/password": {
      const back = String(form.get("back") ?? "/setup");
      const chosen = String(form.get("password") ?? "").trim();
      const min = host.local ? 5 : 12; // online, the server is on the internet
      if (chosen && chosen.length < min) {
        const step = Number(new URL(back, url).searchParams.get("step")) || currentStep(config);
        const s = await state(env, config, host, { ok: false, text: `Use at least ${min} characters for the Zotero password.` });
        return config.setupDone && !back.includes("step=") ? dashboardPage(s) : wizardPage(s, step);
      }
      // Empty: a random one. Local mode: short and easy to type on an iPad. Online: long.
      config.davPassword = chosen || (host.local ? randomEasyPassword() : randomPassword());
      await saveConfig(env, config);
      return redirect(`${back.startsWith("/setup") ? back : "/setup"}${back.includes("?") ? "&" : "?"}newpw=1`);
    }
  }
  return notFound();
}

/** Space used by the Zotero files in the current storage (null if unknown). */
async function usageOf(config: Config): Promise<Usage | null> {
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

async function saveProvider(form: FormData, env: Env, config: Config, host: HostInfo): Promise<Response> {
  const id = String(form.get("id") ?? "");
  const provider = getProvider(id);
  const fail = async (text: string) => wizardPage(await state(env, config, host, { ok: false, text }), 3);
  if (!provider || provider.status !== "available" || (provider.kind === "local" && !host.local)) {
    return fail("This option is not available here.");
  }

  const next: Config = { ...config };
  if (provider.kind === "demo") {
    next.provider = { id: "demo" };
  } else if (provider.kind === "local") {
    const folder = String(form.get("folder") ?? "").trim();
    // Absolute Windows (C:\...) or Unix (/...) path.
    if (!/^([a-zA-Z]:[\\/]|\/)/.test(folder)) return fail("Enter the full path of a folder, for example F:\\ZoteroFiles.");
    next.provider = { id: "local", folder };
  } else if (provider.kind === "webdav") {
    const previous = config.provider?.id === id ? config.provider.webdav : undefined;
    const password = String(form.get("password") ?? "") || previous?.password || "";
    next.provider = {
      id,
      webdav: { url: String(form.get("url") ?? "").trim(), username: String(form.get("username") ?? "").trim(), password },
    };
    try {
      new URL(next.provider.webdav!.url);
    } catch {
      return fail("That WebDAV address is not valid.");
    }
  }

  let storage: Storage | null;
  try {
    storage = await storageFor(next);
  } catch (err) {
    return fail(`This storage could not be opened: ${(err as Error).message}`);
  }
  if (!storage) return fail("This storage could not be opened.");
  const test = await testStorage(storage);
  if (!test.ok) return fail(test.text);
  await saveConfig(env, next);
  return redirect(stepUnlocked(next, 4) ? "/setup?step=4&tested=1" : "/setup?step=3&tested=1");
}

/** Write, read back and delete a small file to prove the storage works. */
export async function testStorage(storage: Storage): Promise<{ ok: boolean; text: string }> {
  const name = "zotbridge-test.txt";
  const payload = `ZotBridge test ${new Date().toISOString()}`;
  try {
    const root = await storage.stat("", true);
    if (!root) return { ok: false, text: "The storage folder was not found. Check the address." };
    await storage.write(name, new TextEncoder().encode(payload).buffer as ArrayBuffer, payload.length, "text/plain");
    const back = await storage.read(name);
    const content = back ? await new Response(back.body as BodyInit).text() : null;
    await storage.remove(name);
    if (content !== payload) return { ok: false, text: "The test file could not be read back." };
    return { ok: true, text: "Test file written, read and deleted." };
  } catch (err) {
    if (err instanceof RemoteError && err.status === 401) return { ok: false, text: "The storage refused the username or password." };
    return { ok: false, text: `Test failed: ${(err as Error).message}` };
  }
}
