/**
 * Passwords and sessions.
 *  - Zotero authenticates with HTTP Basic auth (username + generated password).
 *  - The setup page uses a password chosen by the owner, kept as a PBKDF2 hash,
 *    and a signed session cookie.
 */

const enc = new TextEncoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < Math.max(ab.length, bb.length); i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

/** A random password that is easy to copy: letters and digits only. */
export function randomPassword(length = 24): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

/**
 * Short password, easy to type on an iPad or phone: 5 lowercase letters and
 * digits, without look-alikes (0/o, 1/l/i). Safe enough in local mode because
 * the server is only reachable at home or through Tailscale, and repeated
 * wrong passwords are blocked (see src/index.ts).
 */
export function randomEasyPassword(length = 5): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function randomKey(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

// Kept moderate so a login stays within the Workers free-plan CPU budget.
const PBKDF2_ITERATIONS = 20_000;

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return b64url(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64url(salt)}$${await pbkdf2(password, salt, PBKDF2_ITERATIONS)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, iter, salt, hash] = stored.split("$");
  if (scheme !== "pbkdf2" || !iter || !salt || !hash) return false;
  return safeEqual(await pbkdf2(password, fromB64url(salt), Number(iter)), hash);
}

/** Check an HTTP Basic Authorization header. */
export function checkBasicAuth(header: string | null, user: string, password: string): boolean {
  if (!header || !header.toLowerCase().startsWith("basic ")) return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(escape(atob(header.slice(6).trim())));
  } catch {
    return false;
  }
  const i = decoded.indexOf(":");
  if (i < 0) return false;
  return safeEqual(decoded.slice(0, i), user) && safeEqual(decoded.slice(i + 1), password);
}

async function hmac(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

const SESSION_HOURS = 12;
export const SESSION_COOKIE = "zb_session";

export async function makeSession(key: string): Promise<string> {
  const expires = Date.now() + SESSION_HOURS * 3600_000;
  return `${expires}.${await hmac(key, String(expires))}`;
}

export async function checkSession(cookieHeader: string | null, key: string | undefined): Promise<boolean> {
  if (!cookieHeader || !key) return false;
  const match = cookieHeader.split(";").map((c) => c.trim()).find((c) => c.startsWith(SESSION_COOKIE + "="));
  if (!match) return false;
  const [expires, sig] = match.slice(SESSION_COOKIE.length + 1).split(".");
  if (!expires || !sig || Number(expires) < Date.now()) return false;
  return safeEqual(sig, await hmac(key, expires));
}
