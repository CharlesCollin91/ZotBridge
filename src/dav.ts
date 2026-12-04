/**
 * The WebDAV server Zotero talks to.
 *
 * Zotero (desktop, iOS and Android) only uses a small part of WebDAV:
 *   OPTIONS   check the URL is a WebDAV server (needs a "DAV" header)
 *   PROPFIND  Depth 0: does the "zotero" folder exist?  Depth 1: list it (orphan purge)
 *   GET       download <KEY>.zip / <KEY>.prop, and "nonexistent.prop" must give 404
 *   PUT       upload <KEY>.zip / <KEY>.prop and "zotero-test-file.prop"
 *   DELETE    remove files (200/204, or 404 if already gone)
 *   MKCOL     create the "zotero" folder
 * This module implements exactly that, on top of any Storage backend.
 */
import type { Storage, Body } from "./storage/types";
import { ParentMissingError } from "./storage/types";
import { buildMultistatus, type MultistatusItem } from "./xml";

export const ALLOWED_METHODS = "OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL";

const text = (status: number, body = "", extra: Record<string, string> = {}) =>
  new Response(status === 204 || body === "" ? null : body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", ...extra },
  });

/**
 * Turn the request path into a storage path.
 * Returns null for anything unsafe (".." segments, encoded slashes...).
 */
export function toStoragePath(pathname: string, prefix: string): string | null {
  if (!pathname.startsWith(prefix)) return null;
  const rest = pathname.slice(prefix.length);
  const segments: string[] = [];
  for (const raw of rest.split("/")) {
    if (raw === "") continue;
    let seg: string;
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

/** Handle one WebDAV request. `prefix` is the URL path of the DAV root, e.g. "/dav". */
export async function handleDav(request: Request, storage: Storage, prefix: string): Promise<Response> {
  const url = new URL(request.url);
  const path = toStoragePath(url.pathname, prefix);
  if (path === null) return text(400, "Invalid path");
  const method = request.method.toUpperCase();

  switch (method) {
    case "OPTIONS":
      return new Response(null, {
        status: 200,
        headers: { DAV: "1", Allow: ALLOWED_METHODS, "MS-Author-Via": "DAV", "Content-Length": "0" },
      });

    case "PROPFIND":
      return propfind(request, storage, path, url.pathname);

    case "GET":
    case "HEAD": {
      // GET reads directly (one round trip to the storage): Zotero checks
      // thousands of ".prop" files per sync, most of them often missing.
      if (method === "HEAD") {
        const info = await storage.stat(path);
        if (!info) return text(404);
        if (info.isDir) return text(405, "", { Allow: "OPTIONS, PROPFIND, MKCOL" });
        return new Response(null, {
          status: 200,
          headers: { "Content-Length": String(info.size), "Last-Modified": info.modified.toUTCString(), "Cache-Control": "no-store" },
        });
      }
      if (path === "" || url.pathname.endsWith("/")) return text(405, "", { Allow: "OPTIONS, PROPFIND, MKCOL" });
      const file = await storage.read(path);
      if (!file) return text(404, "Not found");
      const headers: Record<string, string> = {
        "Content-Type": file.contentType || "application/octet-stream",
        "Last-Modified": file.modified.toUTCString(),
        "Cache-Control": "no-store",
      };
      if (file.size) headers["Content-Length"] = String(file.size);
      if (file.etag) headers["ETag"] = file.etag;
      return new Response(file.body as BodyInit, { status: 200, headers });
    }

    case "PUT": {
      if (path === "" || url.pathname.endsWith("/")) return text(405, "Cannot PUT a folder");
      const lengthHeader = request.headers.get("Content-Length");
      const size = lengthHeader !== null && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : null;
      const body: Body = request.body ?? new ArrayBuffer(0);
      try {
        const { created } = await storage.write(path, body, size, request.headers.get("Content-Type") ?? undefined);
        return text(created ? 201 : 204);
      } catch (err) {
        if (err instanceof ParentMissingError) return text(409, "Parent folder does not exist");
        throw err;
      }
    }

    case "DELETE": {
      if (path === "" || url.pathname.endsWith("/")) return text(403, "Deleting folders is disabled");
      // Zotero only deletes attachment files (.zip/.prop) and its test file:
      // those go straight to the storage. Anything else is checked first, and
      // folders are never deleted (that would wipe a library).
      if (!/\.(zip|prop|txt)$/i.test(path)) {
        const info = await storage.stat(path);
        if (!info) return text(404, "Not found");
        if (info.isDir) return text(403, "Deleting folders is disabled");
      }
      return (await storage.remove(path)) ? text(204) : text(404, "Not found");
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

async function propfind(request: Request, storage: Storage, path: string, requestPath: string): Promise<Response> {
  const depthHeader = (request.headers.get("Depth") ?? "infinity").toLowerCase();
  // Zotero only uses 0 and 1; "infinity" is answered like 1 to keep requests small.
  const depth = depthHeader === "0" ? 0 : 1;
  const wantsFolder = path === "" || requestPath.endsWith("/");

  // Folder listing (Zotero's orphan purge): one storage call instead of two.
  if (depth === 1 && wantsFolder) {
    const children = await storage.list(path);
    if (!children) return text(404, "Not found");
    const selfHref = requestPath;
    const items: MultistatusItem[] = [{ href: selfHref, info: { name: "", isDir: true, size: 0, modified: new Date() } }];
    for (const child of children) {
      items.push({ href: selfHref + encodeURIComponent(child.name) + (child.isDir ? "/" : ""), info: child });
    }
    return multistatus(items);
  }

  const info = await storage.stat(path, wantsFolder);
  if (!info) return text(404, "Not found");

  const selfHref = info.isDir && !requestPath.endsWith("/") ? requestPath + "/" : requestPath;
  const items: MultistatusItem[] = [{ href: selfHref, info }];

  if (info.isDir && depth === 1) {
    const children = (await storage.list(path)) ?? [];
    for (const child of children) {
      items.push({
        href: selfHref + encodeURIComponent(child.name) + (child.isDir ? "/" : ""),
        info: child,
      });
    }
  }

  return multistatus(items);
}

function multistatus(items: MultistatusItem[]): Response {
  return new Response(buildMultistatus(items), {
    status: 207,
    headers: { "Content-Type": "application/xml; charset=utf-8" },
  });
}
