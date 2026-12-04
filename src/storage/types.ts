/**
 * Storage backend contract.
 *
 * Every place ZotBridge can keep files (an in-memory test store, a remote
 * WebDAV server, OneDrive, Google Drive, Dropbox...) implements this small
 * interface. The WebDAV layer (src/dav.ts) only talks to this interface, so
 * adding a provider never touches the protocol code.
 *
 * Paths are relative to the storage root, without leading or trailing
 * slashes: "" is the root, "zotero" is a folder, "zotero/ABCD1234.zip" a file.
 */

export interface EntryInfo {
  /** Last path segment ("" for the root). */
  name: string;
  isDir: boolean;
  /** Size in bytes (0 for folders). */
  size: number;
  modified: Date;
  etag?: string;
}

export type Body = ReadableStream<Uint8Array> | ArrayBuffer;

export interface ReadResult {
  body: Body;
  size: number;
  modified: Date;
  contentType?: string;
  etag?: string;
}

export type MakeDirResult = "created" | "exists" | "no-parent";

export interface Storage {
  /**
   * Information about a file or folder, or null if it does not exist.
   * `dirHint` is true when the client asked for a folder (URL ending in "/"),
   * which lets remote backends ask the right URL first.
   */
  stat(path: string, dirHint?: boolean): Promise<EntryInfo | null>;

  /** Direct children of a folder, or null if the folder does not exist. */
  list(dirPath: string): Promise<EntryInfo[] | null>;

  /** File content, or null if the file does not exist. */
  read(path: string): Promise<ReadResult | null>;

  /**
   * Create or replace a file. `size` is the byte length when known.
   * Throws ParentMissingError when the parent folder does not exist.
   */
  write(path: string, body: Body, size: number | null, contentType?: string): Promise<{ created: boolean }>;

  /** Delete a file. Returns false if it did not exist. */
  remove(path: string): Promise<boolean>;

  /** Create a folder. */
  makeDir(path: string): Promise<MakeDirResult>;

  /**
   * Optional: the last `bytes` bytes of a file and its full size, without
   * reading it all. Used to show the PDF name stored inside a Zotero .zip.
   */
  readTail?(path: string, bytes: number): Promise<{ data: Uint8Array; size: number } | null>;
}

/** Split "a/b/c" into parent "a/b" and name "c". */
export function splitPath(path: string): { parent: string; name: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { parent: "", name: path } : { parent: path.slice(0, i), name: path.slice(i + 1) };
}

/** Read a Body fully into memory. */
export async function bodyToArrayBuffer(body: Body): Promise<ArrayBuffer> {
  if (body instanceof ArrayBuffer) return body;
  return await new Response(body).arrayBuffer();
}

/** Thrown by Storage.write when the parent folder does not exist (WebDAV answers 409). */
export class ParentMissingError extends Error {
  constructor(path: string) {
    super(`Parent folder of "${path}" does not exist`);
  }
}
