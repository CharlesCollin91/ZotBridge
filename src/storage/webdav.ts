/**
 * Remote WebDAV storage (InfiniCLOUD, Koofr, Nextcloud, a NAS...).
 *
 * ZotBridge forwards each operation to the remote server, so the Zotero
 * settings on every device always point to ZotBridge, and the user can switch
 * provider later without touching Zotero again.
 */
import { ParentMissingError, splitPath, type Body, type EntryInfo, type MakeDirResult, type ReadResult, type Storage } from "./types";
import { parseMultistatus } from "../xml";

export interface WebDavSettings {
  /** Base URL of the remote folder, e.g. https://app.koofr.net/dav/Koofr */
  url: string;
  username: string;
  password: string;
}

type FetchFn = (input: Request | string, init?: RequestInit) => Promise<Response>;

const PROPFIND_BODY =
  '<?xml version="1.0" encoding="utf-8"?><D:propfind xmlns:D="DAV:"><D:prop>' +
  "<D:resourcetype/><D:getcontentlength/><D:getlastmodified/><D:getetag/></D:prop></D:propfind>";

export class WebDavStorage implements Storage {
  private base: URL;
  private auth: string;

  constructor(settings: WebDavSettings, private fetchFn: FetchFn = (i, init) => fetch(i, init)) {
    const url = settings.url.trim().endsWith("/") ? settings.url.trim() : settings.url.trim() + "/";
    this.base = new URL(url);
    this.auth = "Basic " + btoa(unescape(encodeURIComponent(`${settings.username}:${settings.password}`)));
  }

  private urlFor(path: string, isDir = false): string {
    const encoded = path
      .split("/")
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");
    return new URL(encoded + (isDir && encoded ? "/" : ""), this.base).toString();
  }

  private async request(method: string, url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Authorization", this.auth);
    return this.fetchFn(url, { ...init, method, headers, redirect: "follow" });
  }

  private async propfind(path: string, depth: "0" | "1"): Promise<{ status: number; entries: EntryInfo[] }> {
    const url = this.urlFor(path, true);
    const res = await this.request("PROPFIND", url, {
      body: PROPFIND_BODY,
      headers: { Depth: depth, "Content-Type": "text/xml; charset=utf-8" },
    });
    if (res.status === 404) return { status: 404, entries: [] };
    if (res.status !== 207) throw new RemoteError("PROPFIND", res.status);
    const parsed = parseMultistatus(await res.text());
    const basePath = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, "");
    const entries = parsed.map((r) => {
      const hrefPath = decodeURIComponent(new URL(r.href, url).pathname).replace(/\/+$/, "");
      const isSelf = hrefPath === basePath;
      return {
        name: isSelf ? splitPath(path).name : hrefPath.slice(hrefPath.lastIndexOf("/") + 1),
        isDir: r.isDir,
        size: r.size,
        modified: r.modified,
        etag: r.etag,
        isSelf,
      };
    });
    // Put the entry describing the requested path first.
    entries.sort((a, b) => Number(b.isSelf) - Number(a.isSelf));
    return { status: 207, entries: entries.map(({ isSelf: _s, ...e }) => e) };
  }

  async stat(path: string, dirHint = false): Promise<EntryInfo | null> {
    // One request: ask the folder form when the client asked for a folder.
    // Servers that need the other form answer with a redirect, which fetch follows.
    const res = await this.request("PROPFIND", this.urlFor(path, dirHint || path === ""), {
      body: PROPFIND_BODY,
      headers: { Depth: "0", "Content-Type": "text/xml; charset=utf-8" },
    });
    if (res.status === 404) return null;
    if (res.status !== 207) throw new RemoteError("PROPFIND", res.status);
    const [first] = parseMultistatus(await res.text());
    if (!first) return null;
    return { name: splitPath(path).name, isDir: first.isDir, size: first.size, modified: first.modified, etag: first.etag };
  }

  async list(dirPath: string): Promise<EntryInfo[] | null> {
    const { status, entries } = await this.propfind(dirPath, "1");
    if (status === 404) return null;
    return entries.slice(1).filter((e) => e.name !== "");
  }

  async read(path: string): Promise<ReadResult | null> {
    const res = await this.request("GET", this.urlFor(path));
    if (res.status === 404) return null;
    if (!res.ok || !res.body) throw new RemoteError("GET", res.status);
    const lm = res.headers.get("Last-Modified");
    return {
      body: res.body,
      size: Number(res.headers.get("Content-Length") ?? 0),
      modified: lm ? new Date(lm) : new Date(),
      contentType: res.headers.get("Content-Type") ?? undefined,
      etag: res.headers.get("ETag") ?? undefined,
    };
  }

  async write(path: string, body: Body, size: number | null, contentType?: string): Promise<{ created: boolean }> {
    const headers: Record<string, string> = { "Content-Type": contentType || "application/octet-stream" };
    let payload: BodyInit = body as BodyInit;
    const init: RequestInit & { duplex?: string } = { headers };
    if (body instanceof ReadableStream) {
      // Many WebDAV servers reject chunked uploads, so keep an exact length when we know it.
      const FLS = (globalThis as unknown as { FixedLengthStream?: new (n: number) => TransformStream }).FixedLengthStream;
      if (size != null && FLS) {
        const fixed = new FLS(size);
        body.pipeTo(fixed.writable).catch(() => {});
        payload = fixed.readable;
      } else if (!FLS) {
        // Outside Workers (tests, local tools): buffer the body.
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

  async remove(path: string): Promise<boolean> {
    const res = await this.request("DELETE", this.urlFor(path));
    if (res.status === 404) return false;
    if (res.ok) return true;
    throw new RemoteError("DELETE", res.status);
  }

  async makeDir(path: string): Promise<MakeDirResult> {
    const res = await this.request("MKCOL", this.urlFor(path, true));
    if (res.status === 201 || res.status === 200) return "created";
    if (res.status === 405) return "exists";
    if (res.status === 409) return "no-parent";
    throw new RemoteError("MKCOL", res.status);
  }
}

export class RemoteError extends Error {
  constructor(public method: string, public status: number) {
    super(`Remote storage answered HTTP ${status} to ${method}`);
  }
}
