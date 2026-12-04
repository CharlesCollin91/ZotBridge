/**
 * Zotero uploads each attachment as KEY.zip, with the file (usually a PDF)
 * inside under its real name. Reading the zip's central directory, at the end
 * of the file, gives that name without unpacking anything.
 */

/** Names of the files inside a zip, from the zip's last bytes; null if they are not all there. */
export function zipEntryNames(tail: Uint8Array, fileSize: number): string[] | null {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  // End of central directory record: signature 0x06054b50, at least 22 bytes from the end.
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0 && i >= tail.length - 22 - 65535; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  let p = cdOffset - (fileSize - tail.length); // position of the central directory in `tail`
  if (p < 0) return null;
  const names: string[] = [];
  for (let n = 0; n < count && p + 46 <= tail.length; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) return null;
    const flags = view.getUint16(p + 8, true);
    const nameLength = view.getUint16(p + 28, true);
    const extraLength = view.getUint16(p + 30, true);
    const commentLength = view.getUint16(p + 32, true);
    const raw = tail.subarray(p + 46, p + 46 + nameLength);
    // Bit 11: the name is UTF-8. Otherwise it is an old code page; latin1 is close enough.
    names.push(new TextDecoder(flags & 0x800 ? "utf-8" : "latin1").decode(raw));
    p += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

/** The attachment's name for display, e.g. "Smith - 2020 - Housing.pdf", or null. */
export function attachmentName(tail: Uint8Array, fileSize: number): string | null {
  const names = zipEntryNames(tail, fileSize)?.filter((n) => !n.endsWith("/")) ?? [];
  if (!names.length) return null;
  const main = names.find((n) => /\.pdf$/i.test(n)) ?? names[0];
  const base = main.split("/").pop() ?? main;
  return names.length > 1 ? `${base} (+${names.length - 1} more)` : base;
}
