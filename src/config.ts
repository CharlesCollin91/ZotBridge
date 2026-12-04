/**
 * ZotBridge settings, stored as one JSON value in Workers KV.
 * Each deployment belongs to one person, so there is a single record.
 */
import type { WebDavSettings } from "./storage/webdav";

export interface Env {
  ZB_KV: KVNamespace;
  /** "1" logs every WebDAV request (local debugging). */
  ZB_DEBUG?: string;
  /** "local" when running on the user's computer (src/node.ts). */
  ZB_HOST?: string;
  /** Local mode: comma-separated addresses other devices can use, e.g. http://192.168.1.20:8787 */
  ZB_LAN_URLS?: string;
}

export interface ProviderSetting {
  id: string;
  /** For WebDAV providers. */
  webdav?: WebDavSettings;
  /** For the "This computer" provider (local mode): absolute folder path. */
  folder?: string;
}

export interface Config {
  version: 1;
  /** PBKDF2 hash of the setup-page password. Missing until the owner claims the bridge. */
  adminHash?: string;
  /** Secret used to sign setup-page session cookies. */
  sessionKey?: string;
  /** Credentials Zotero uses to reach this bridge. */
  davUser: string;
  davPassword?: string;
  provider?: ProviderSetting;
  /** Local mode: optional address that reaches this computer from anywhere (e.g. Tailscale https://pc.tailnet.ts.net). */
  remoteUrl?: string;
  /** Steps of the safe-switch checklist the owner ticked (1-8). */
  checklist?: number[];
  /** Option picked in step 1 (src/options.ts). */
  choice?: string;
  /** The owner is not moving from Zotero Storage: safety ticks are skipped. */
  noMigration?: boolean;
  /** All steps finished: the setup page shows the dashboard. */
  setupDone?: boolean;
  updatedAt?: string;
}

const KEY = "config";
const CACHE_MS = 30_000;
let cache: { value: Config; at: number } | null = null;

export function emptyConfig(): Config {
  return { version: 1, davUser: "zotero" };
}

export async function loadConfig(env: Env, fresh = false): Promise<Config> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const raw = await env.ZB_KV.get(KEY);
  const value: Config = raw ? { ...emptyConfig(), ...JSON.parse(raw) } : emptyConfig();
  cache = { value, at: Date.now() };
  return value;
}

export async function saveConfig(env: Env, config: Config): Promise<void> {
  config.updatedAt = new Date().toISOString();
  await env.ZB_KV.put(KEY, JSON.stringify(config));
  cache = { value: config, at: Date.now() };
}

/** For tests. */
export function clearConfigCache(): void {
  cache = null;
}
