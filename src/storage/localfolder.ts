/**
 * Local folder storage: Zotero files are kept in a folder on this computer.
 * Only available when ZotBridge runs on the computer itself (local mode,
 * src/node.ts); the Cloudflare version never imports this file.
 *
 * Uploads are written to a temporary file first and renamed when complete,
 * so an interrupted upload never leaves a half-written attachment behind.
 */
import { promises as fs, createReadStream, createWriteStream } from "node:fs";
import { join, relative, isAbsolute, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { randomBytes } from "node:crypto";
import { ParentMissingError, splitPath, type Body, type EntryInfo, type MakeDirResult, type ReadResult, type Storage } from "./types";

const TEMP_MARK = ".zbtmp-";

export class LocalFolderStorage implements Storage {
  constructor(private root: string) {}

  /** Create the root folder (and its parents) if it does not exist yet. */
  async ensureRoot(): Promise<void> {
    await fs.mkdir(this.root, { recursive: true });
  }

  private abs(path: string): string {
    const full = join(this.root, ...path.split("/").filter(Boolean));
    const rel = relative(this.root, full);
    if (rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
      throw new Error("Path escapes the storage folder");
    }
    return full;
  }

  private info(name: string, st: import("node:fs").Stats): EntryInfo {
    return { name, isDir: st.isDirectory(), size: st.isDirectory() ? 0 : st.size, modified: st.mtime };
  }

  async stat(path: string): Promise<EntryInfo | null> {
    try {
      return this.info(splitPath(path).name, await fs.stat(this.abs(path)));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  async list(dirPath: string): Promise<EntryInfo[] | null> {
    let names: string[];
    try {
      names = await fs.readdir(this.abs(dirPath));
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    const out: EntryInfo[] = [];
    for (const name of names) {
      if (name.includes(TEMP_MARK)) continue;
      try {
        out.push(this.info(name, await fs.stat(join(this.abs(dirPath), name))));
      } catch {
        /* removed meanwhile */
      }
    }
    return out;
  }

  async readTail(path: string, bytes: number): Promise<{ data: Uint8Array; size: number } | null> {
    let handle: import("node:fs/promises").FileHandle | null = null;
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

  async read(path: string): Promise<ReadResult | null> {
    const full = this.abs(path);
    let st: import("node:fs").Stats;
    try {
      st = await fs.stat(full);
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
    if (st.isDirectory()) return null;
    const body = Readable.toWeb(createReadStream(full)) as unknown as ReadableStream<Uint8Array>;
    return { body, size: st.size, modified: st.mtime };
  }

  async write(path: string, body: Body, size: number | null): Promise<{ created: boolean }> {
    const full = this.abs(path);
    const created = (await this.stat(path)) === null;
    const temp = `${full}${TEMP_MARK}${randomBytes(6).toString("hex")}`;
    try {
      if (body instanceof ArrayBuffer) {
        await fs.writeFile(temp, new Uint8Array(body));
      } else {
        await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream), createWriteStream(temp));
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

  async remove(path: string): Promise<boolean> {
    try {
      await fs.unlink(this.abs(path));
      return true;
    } catch (err) {
      if (isMissing(err)) return false;
      throw err;
    }
  }

  async makeDir(path: string): Promise<MakeDirResult> {
    try {
      await fs.mkdir(this.abs(path));
      return "created";
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EEXIST") return "exists";
      if (code === "ENOENT") return "no-parent";
      throw err;
    }
  }
}

function isMissing(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}
