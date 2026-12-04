/**
 * In-memory storage. Used by the automated tests, and by the "demo" provider
 * so a fresh deployment can be checked before connecting a real cloud.
 * Content is lost whenever the Worker restarts: never use it for real data.
 */
import { bodyToArrayBuffer, ParentMissingError, splitPath, type Body, type EntryInfo, type MakeDirResult, type ReadResult, type Storage } from "./types";

interface FileEntry {
  data: ArrayBuffer;
  modified: Date;
  contentType?: string;
}

export class MemoryStorage implements Storage {
  private files = new Map<string, FileEntry>();
  private dirs = new Map<string, Date>([["", new Date()]]);

  async stat(path: string): Promise<EntryInfo | null> {
    const dir = this.dirs.get(path);
    if (dir) return { name: splitPath(path).name, isDir: true, size: 0, modified: dir };
    const file = this.files.get(path);
    if (file) return { name: splitPath(path).name, isDir: false, size: file.data.byteLength, modified: file.modified };
    return null;
  }

  async list(dirPath: string): Promise<EntryInfo[] | null> {
    if (!this.dirs.has(dirPath)) return null;
    const out: EntryInfo[] = [];
    for (const [p, modified] of this.dirs) {
      if (p !== "" && splitPath(p).parent === dirPath) out.push({ name: splitPath(p).name, isDir: true, size: 0, modified });
    }
    for (const [p, f] of this.files) {
      if (splitPath(p).parent === dirPath) out.push({ name: splitPath(p).name, isDir: false, size: f.data.byteLength, modified: f.modified });
    }
    return out;
  }

  async readTail(path: string, bytes: number): Promise<{ data: Uint8Array; size: number } | null> {
    const f = this.files.get(path);
    if (!f) return null;
    const all = new Uint8Array(f.data);
    return { data: all.slice(Math.max(0, all.length - bytes)), size: all.length };
  }

  async read(path: string): Promise<ReadResult | null> {
    const f = this.files.get(path);
    if (!f) return null;
    return { body: f.data.slice(0), size: f.data.byteLength, modified: f.modified, contentType: f.contentType };
  }

  async write(path: string, body: Body, _size: number | null, contentType?: string): Promise<{ created: boolean }> {
    if (!this.dirs.has(splitPath(path).parent)) throw new ParentMissingError(path);
    const created = !this.files.has(path);
    this.files.set(path, { data: await bodyToArrayBuffer(body), modified: new Date(), contentType });
    return { created };
  }

  async remove(path: string): Promise<boolean> {
    return this.files.delete(path);
  }

  async makeDir(path: string): Promise<MakeDirResult> {
    if (this.dirs.has(path) || this.files.has(path)) return "exists";
    if (!this.dirs.has(splitPath(path).parent)) return "no-parent";
    this.dirs.set(path, new Date());
    return "created";
  }
}
