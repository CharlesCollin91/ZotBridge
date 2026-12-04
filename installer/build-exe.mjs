// Builds the Windows program: dist/ZotBridge.exe (the server with Node.js inside),
// then, if NSIS is installed, the installer dist/ZotBridge-Setup.exe.
//   npm run build:exe
import { build } from "esbuild";
import { exec } from "@yao-pkg/pkg";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(`${root}/package.json`, "utf8")).version; // e.g. 1.0.0
const label = version.replace(/\.0$/, ""); // e.g. 1.0, as shown to people
mkdirSync(`${root}/dist`, { recursive: true });

// 1. One CommonJS file (what pkg packs best).
await build({
  entryPoints: [`${root}/src/node.ts`],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  outfile: `${root}/dist/zotbridge.cjs`,
  define: { "import.meta.url": "__zbUrl" },
  banner: { js: 'const __zbUrl = require("url").pathToFileURL(__filename).href;' },
  logLevel: "warning",
});

// 2. ZotBridge.exe: that file plus Node.js, nothing to install.
await exec([`${root}/dist/zotbridge.cjs`, "--targets", "node22-win-x64", "--output", `${root}/dist/ZotBridge.exe`]);

// 3. The installer (needs NSIS: makensis on the PATH, or its default Windows folder).
const windowsPaths = ["C:\\Program Files (x86)\\NSIS\\makensis.exe", "C:\\Program Files\\NSIS\\makensis.exe"];
const makensis = windowsPaths.find((c) => existsSync(c)) ?? "makensis";
try {
  execFileSync(makensis, [`-DVERSION=${version}`, `-DLABEL=${label}`, join(root, "installer", "ZotBridge.nsi")], { stdio: "inherit" });
} catch {
  console.log("NSIS not found: dist/ZotBridge.exe is built, the installer is not.");
  process.exit(process.env.CI ? 1 : 0); // on GitHub, a missing installer is an error
}

// 4. Fingerprint, so anyone can check the download is the one built here.
const setup = "ZotBridge-Setup.exe"; // same name for every version: the download link never changes
const hash = createHash("sha256").update(readFileSync(`${root}/dist/${setup}`)).digest("hex");
writeFileSync(`${root}/dist/${setup}.sha256`, `${hash}  ${setup}\n`);
console.log(`dist/${setup}\nSHA-256 ${hash}`);
