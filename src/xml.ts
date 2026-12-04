/**
 * Minimal XML helpers for WebDAV multistatus documents.
 * Workers have no DOMParser, and we only need a handful of DAV properties,
 * so a small namespace-tolerant reader is enough.
 */
import type { EntryInfo } from "./storage/types";

export function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
}

function unescapeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

export interface MultistatusItem {
  href: string;
  info: EntryInfo;
}

/** Build a 207 Multi-Status body for PROPFIND. */
export function buildMultistatus(items: MultistatusItem[]): string {
  const parts = items.map(({ href, info }) => {
    const props = [
      info.isDir ? "<D:resourcetype><D:collection/></D:resourcetype>" : "<D:resourcetype/>",
      info.isDir ? "" : `<D:getcontentlength>${info.size}</D:getcontentlength>`,
      `<D:getlastmodified>${info.modified.toUTCString()}</D:getlastmodified>`,
      info.etag ? `<D:getetag>${escapeXml(info.etag)}</D:getetag>` : "",
      info.isDir ? "" : "<D:getcontenttype>application/octet-stream</D:getcontenttype>",
    ].join("");
    return (
      `<D:response><D:href>${escapeXml(href)}</D:href>` +
      `<D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
    );
  });
  return `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">${parts.join("")}</D:multistatus>`;
}

const tag = (name: string) => new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, "i");

export interface ParsedResponse {
  href: string;
  isDir: boolean;
  size: number;
  modified: Date;
  etag?: string;
}

/** Read the <response> entries of a multistatus document from any WebDAV server. */
export function parseMultistatus(xml: string): ParsedResponse[] {
  const out: ParsedResponse[] = [];
  const responseRe = /<(?:[\w.-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?response>/gi;
  let m: RegExpExecArray | null;
  while ((m = responseRe.exec(xml))) {
    const block = m[1];
    const href = tag("href").exec(block)?.[1]?.trim();
    if (!href) continue;
    // Only read properties from the successful propstat, if the server split them.
    const ok = /<(?:[\w.-]+:)?propstat\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?propstat>/gi;
    let props = "";
    let p: RegExpExecArray | null;
    let sawPropstat = false;
    while ((p = ok.exec(block))) {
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
    const modified = lm ? new Date(unescapeXml(lm)) : new Date(0);
    out.push({
      href: unescapeXml(href),
      isDir,
      size: Number.isFinite(len) ? len : 0,
      modified: isNaN(modified.getTime()) ? new Date(0) : modified,
      etag: etag ? unescapeXml(etag) : undefined,
    });
  }
  return out;
}
