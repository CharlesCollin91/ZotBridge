/**
 * The storage places a user can pick on the setup page.
 *
 * "webdav" providers already speak WebDAV: ZotBridge simply relays to them.
 * "api" providers (OneDrive, Google Drive, Dropbox) need ZotBridge to
 * translate WebDAV into their own API.
 *
 * Free-space figures are shown in the "?" tooltip. They come from each
 * provider's public plans and may change: keep `checked` up to date.
 */

export type ProviderKind = "webdav" | "api" | "demo" | "local";
export type ProviderStatus = "available" | "coming-soon";

export interface ProviderInfo {
  id: string;
  name: string;
  kind: ProviderKind;
  status: ProviderStatus;
  /** Free space in GB, or null when it depends on the user. */
  freeGB: number | null;
  /** Text of the "?" tooltip. */
  freeNote: string;
  /** Short help shown when the provider is selected. */
  help: string;
  signupUrl?: string;
  /** Pre-filled WebDAV URL (webdav providers only). */
  defaultUrl?: string;
  urlPlaceholder?: string;
  usernameLabel?: string;
  passwordLabel?: string;
  /** "Learn more": when this option fits. */
  situation: string;
  /** "Learn more": what choosing it does. */
  does: string;
  /** Short "Good for" points shown when the provider is selected. */
  pros: string[];
  /** Short "Limits" points shown when the provider is selected. */
  limits: string[];
  /** Month the free-space figure was last checked. */
  checked: string;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "local",
    name: "This computer",
    kind: "local",
    status: "available",
    freeGB: null,
    freeNote: "Free, no account. Uses space on your own disk. Your iPad and phone sync over your home Wi-Fi while this computer is on.",
    help:
      "Choose a folder on this computer. ZotBridge keeps your Zotero files there (one .zip and one .prop per attachment). " +
      "The folder is created if it does not exist.",
    situation: "You want your PDFs on your own disk, with no account and no size limit, and this computer is often on.",
    does: "ZotBridge saves each Zotero attachment as files in the folder you choose on this computer. Zotero on this computer uses it directly. Your iPad, phone and other computers fetch the files from this computer over your home Wi-Fi, or from anywhere if you add Tailscale.",
    pros: ["No size limit other than your disk", "No account, nothing leaves your home", "Large PDFs (over 100 MB) are fine", "Fast on the home network"],
    limits: ["This computer must be on, with ZotBridge open", "iPad and phone sync on the home Wi-Fi only, unless you add Tailscale (below)", "Keep your own backup of the folder"],
    checked: "2026-12",
  },
  {
    id: "infinicloud",
    name: "InfiniCLOUD",
    kind: "webdav",
    status: "available",
    freeGB: 20,
    freeNote: "20 GB free, no credit card. Servers in Japan. New sign-ups currently go through a waiting list (Dec 2026).",
    help:
      "Create a free account, open My Page, turn on \"Apps Connection\", then copy your WebDAV Connection URL, " +
      "Connection ID and Apps Password here.",
    signupUrl: "https://infini-cloud.net/en/",
    urlPlaceholder: "https://xxxx.teracloud.jp/dav/",
    usernameLabel: "Connection ID",
    passwordLabel: "Apps Password",
    situation: "You want an online copy the iPad can reach anywhere, even with this computer off, and your library fits in 20 GB.",
    does: "Zotero's files go to your InfiniCLOUD space. Devices can also connect to InfiniCLOUD directly with its own WebDAV address, which keeps working when this computer is off. They all see the same files.",
    pros: ["20 GB free, the largest free WebDAV space", "Works anywhere, even with your computer off"],
    limits: ["New accounts go through a waiting list", "Another account to create", "Servers in Japan"],
    checked: "2026-12",
  },
  {
    id: "koofr",
    name: "Koofr",
    kind: "webdav",
    status: "available",
    freeGB: 10,
    freeNote: "10 GB free, no credit card. Servers in the EU.",
    help:
      "Create a free account, then in Preferences > Password > App passwords, generate a password for ZotBridge. " +
      "Username is your Koofr email.",
    signupUrl: "https://koofr.eu/",
    defaultUrl: "https://app.koofr.net/dav/Koofr",
    usernameLabel: "Koofr email",
    passwordLabel: "App password",
    situation: "You want an online copy the iPad can reach anywhere, even with this computer off, and your library fits in 10 GB.",
    does: "Zotero's files go to your Koofr space. Devices can also connect to Koofr directly with its own WebDAV address, which keeps working when this computer is off. They all see the same files.",
    pros: ["Instant sign-up, no credit card", "Works anywhere, even with your computer off", "Zotero can also connect to it directly"],
    limits: ["10 GB free only", "Another account to create", "Some users report occasional errors"],
    checked: "2026-12",
  },
  {
    id: "webdav",
    name: "Other WebDAV server",
    kind: "webdav",
    status: "available",
    freeGB: null,
    freeNote: "Depends on your server (Nextcloud, NAS, hosting plan...).",
    help: "Enter the WebDAV address of the folder where ZotBridge should keep your Zotero files.",
    urlPlaceholder: "https://example.com/remote.php/dav/files/me/",
    usernameLabel: "Username",
    passwordLabel: "Password",
    situation: "You already have a WebDAV server: Nextcloud, a NAS, a hosting plan.",
    does: "ZotBridge relays Zotero's files to a folder on that server.",
    pros: ["Use a server you already have (Nextcloud, NAS...)"],
    limits: ["Space, speed and reliability depend on that server", "The iPad needs an https address"],
    checked: "2026-12",
  },
  {
    id: "onedrive",
    name: "OneDrive",
    kind: "api",
    status: "coming-soon",
    freeGB: 5,
    freeNote: "5 GB free. 1 TB with a Microsoft 365 Personal or Family plan.",
    help: "Sign in with your Microsoft account and allow ZotBridge to use its own folder.",
    situation: "You already use OneDrive and want your PDFs there.",
    does: "Coming soon: ZotBridge will translate Zotero's requests for OneDrive, so your PDFs land in a ZotBridge folder in your OneDrive.",
    pros: ["Uses space you may already have (1 TB with Microsoft 365)"],
    limits: ["Not available yet"],
    checked: "2026-12",
  },
  {
    id: "gdrive",
    name: "Google Drive",
    kind: "api",
    status: "coming-soon",
    freeGB: 15,
    freeNote: "15 GB free, shared with Gmail and Google Photos.",
    help: "Sign in with your Google account. ZotBridge only sees the files it creates.",
    situation: "You already use Google Drive and want your PDFs there.",
    does: "Coming soon: ZotBridge will translate Zotero's requests for Google Drive. It will only see the files it creates.",
    pros: ["15 GB free"],
    limits: ["Not available yet", "Space shared with Gmail and Google Photos"],
    checked: "2026-12",
  },
  {
    id: "dropbox",
    name: "Dropbox",
    kind: "api",
    status: "coming-soon",
    freeGB: 2,
    freeNote: "2 GB free (Dropbox Basic).",
    help: "Sign in with your Dropbox account. ZotBridge only uses its own app folder.",
    situation: "You already use Dropbox and want your PDFs there.",
    does: "Coming soon: ZotBridge will translate Zotero's requests for Dropbox, inside its own app folder.",
    pros: ["Simple and reliable"],
    limits: ["Not available yet", "Only 2 GB free"],
    checked: "2026-12",
  },
  {
    id: "demo",
    name: "Demo (temporary)",
    kind: "demo",
    status: "available",
    freeGB: null,
    freeNote: "For testing only: files live in memory and disappear when the bridge restarts.",
    help: "Use this only to check that Zotero can talk to ZotBridge. Never keep real files here.",
    situation: "You want to check that Zotero can reach ZotBridge before choosing a real storage.",
    does: "Keeps files in memory only. Everything disappears when ZotBridge restarts.",
    pros: ["Check that Zotero can talk to ZotBridge"],
    limits: ["Files disappear when ZotBridge restarts", "Never use it for real files"],
    checked: "2026-12",
  },
];

export function getProvider(id: string | undefined): ProviderInfo | undefined {
  return PROVIDERS.find((p) => p.id === id);
}

/** Providers offered by this host: "This computer" only exists in local mode. */
export function providersFor(local: boolean): ProviderInfo[] {
  return PROVIDERS.filter((p) => (p.kind === "local" ? local : true));
}
