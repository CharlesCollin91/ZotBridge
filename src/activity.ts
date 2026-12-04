/**
 * A short in-memory log of what Zotero did through the bridge, shown on the
 * setup page. Kept since the bridge last started (online, Cloudflare may
 * restart it at any time, so the list can be short).
 */

export interface ActivityEntry {
  at: Date;
  action: string;
  file: string;
  status: number;
  ms: number;
  bytes: number | null;
  /** The file inside the attachment's .zip (e.g. the PDF name), when known. */
  name?: string;
}

const MAX = 15;
const entries: ActivityEntry[] = [];

const ACTIONS: Record<string, string> = { PUT: "Uploaded", GET: "Downloaded", DELETE: "Deleted", MKCOL: "Created folder" };

/** Attachment names already found, by zip path ("zotero/ABCD1234.zip"). */
const names = new Map<string, string>();

export function rememberName(path: string, name: string): void {
  names.set(path.replace(/^\/+/, ""), name);
  for (const e of entries) if (e.file === path.replace(/^\/+/, "")) e.name = name;
}

export function knownName(path: string): string | undefined {
  return names.get(path.replace(/^\/+/, ""));
}

export function recordActivity(request: Request, path: string, status: number, ms: number): ActivityEntry | null {
  const method = request.method.toUpperCase();
  const isAttachment = /\.zip$/i.test(path);
  // Keep what a person cares about: attachment transfers, deletions, folder
  // creation, and every server-side failure. Skip routine checks.
  const interesting =
    (method === "PUT" && isAttachment) ||
    (method === "GET" && isAttachment && status === 200) ||
    (method === "DELETE" && isAttachment && status < 300) ||
    method === "MKCOL" ||
    status >= 500 ||
    status === 413 ||
    status === 409;
  if (!interesting) return null;
  const length = request.headers.get("Content-Length");
  const entry: ActivityEntry = {
    at: new Date(),
    action: ACTIONS[method] ?? method,
    file: path.replace(/^\/+/, ""),
    status,
    ms,
    bytes: method === "PUT" && length && /^\d+$/.test(length) ? Number(length) : null,
    name: knownName(path),
  };
  entries.unshift(entry);
  if (entries.length > MAX) entries.length = MAX;
  return entry;
}

export function recentActivity(): ActivityEntry[] {
  return entries.slice();
}
