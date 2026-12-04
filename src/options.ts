/**
 * The choices shown in step 1, grouped by category.
 *
 * An option is what the person picks ("This computer, everywhere"); it maps
 * to a storage provider (src/providers.ts) and, for local storage, to how
 * other devices reach this computer (home Wi-Fi or Tailscale).
 */

export type OptionStatus = "available" | "waiting" | "soon";
export type Category = "online" | "local" | "soon";

export interface SetupOption {
  id: string;
  category: Category;
  name: string;
  status: OptionStatus;
  /** Shown when hovering the status chip. */
  statusNote: string;
  /** One line under the name on the card. */
  line: string;
  /** About how long installing and setting it up takes. */
  setupTime?: string;
  /** Storage provider id used once chosen. */
  provider: string;
  /** Local options: how other devices reach this computer. */
  access?: "home" | "anywhere";
  situation: string;
  does: string;
  advantages: string[];
  limits: string[];
}

export const CATEGORIES: { id: Category; title: string; subtitle: string }[] = [
  {
    id: "online",
    title: "A. Online (like Zotero Storage)",
    subtitle: "Your files live in a free cloud. Every device reaches them anywhere, even when this computer is off.",
  },
  {
    id: "local",
    title: "B. Local (a server on your computer)",
    subtitle: "Your files live on your own disk, and this computer serves them to your other devices.",
  },
  {
    id: "soon",
    title: "C. Coming soon",
    subtitle: "Not available yet. Hover the status to see why.",
  },
];

const SOON_WHY =
  "These services don't speak WebDAV, so ZotBridge has to translate for them on a server that is always on. " +
  "The free host that fits best, Cloudflare, accepts at most 100 MB per upload, so PDFs larger than 100 MB would not transfer. " +
  "Other free hosts don't fit with certainty: Render falls asleep after 15 minutes without use, Deno Deploy limits free accounts " +
  "without a credit card, and Koyeb, Fly.io, Google Cloud and Oracle ask for a credit card.";

export const OPTIONS: SetupOption[] = [
  {
    id: "koofr",
    category: "online",
    name: "Koofr",
    status: "available",
    statusNote: "Available now. Sign up at koofr.eu in a minute: free, no credit card.",
    line: "Free cloud storage, 10 GB. Free sign-up, no credit card needed.",
    setupTime: "5–10 min",
    provider: "koofr",
    situation: "You want your PDFs on every device, anywhere, even with this computer off, and your library fits in 10 GB.",
    does: "Zotero on every device connects to Koofr directly, so they keep syncing when this computer is off. ZotBridge guides you through the setup, step by step.",
    advantages: ["Works anywhere, even with this computer off", "Instant sign-up, no credit card", "No size limit per PDF"],
    limits: ["Create an account (free)", "10 GB max"],
  },
  {
    id: "infinicloud",
    category: "online",
    name: "InfiniCLOUD",
    status: "waiting",
    statusNote:
      "Because so many people sign up, InfiniCLOUD puts new accounts on a waiting list. You get an email when you can finish creating your account. Existing accounts work normally.",
    line: "Free cloud storage, 20 GB. High demand: new accounts go on a waiting list.",
    setupTime: "5–10 min",
    provider: "infinicloud",
    situation: "You want your PDFs on every device, anywhere, even with this computer off, and your library fits in 20 GB.",
    does: "Zotero on every device connects to InfiniCLOUD directly, so they keep syncing when this computer is off. ZotBridge guides you through the setup, step by step.",
    advantages: ["The largest free WebDAV space (20 GB)", "Works anywhere, even with this computer off", "No size limit per PDF"],
    limits: ["Create an account (free), after a waiting list", "20 GB max"],
  },
  {
    id: "webdav",
    category: "online",
    name: "Other WebDAV server",
    status: "available",
    statusNote: "Available now, if you already have a WebDAV server: Nextcloud, a NAS, a hosting plan.",
    line: "A server you already have. Space depends on it.",
    setupTime: "5–10 min",
    provider: "webdav",
    situation: "You already have a WebDAV server: Nextcloud, a NAS or a hosting plan.",
    does: "Zotero on every device connects to that server directly. ZotBridge guides you through the setup, step by step.",
    advantages: ["Uses what you already have", "Space limited only by your server"],
    limits: ["Requires your own WebDAV server"],
  },
  {
    id: "local-home",
    category: "local",
    name: "This computer, home only",
    status: "available",
    statusNote:
      "Easy to set up. Your devices (computers, iPad, phone) sync only on your home Wi-Fi. Away from home they can't get new files.",
    line: "Your own disk, no account. Devices sync on your home Wi-Fi only.",
    setupTime: "10 min",
    provider: "local",
    access: "home",
    situation: "Your devices mostly sync at home, and you want no account and no size limit.",
    does: "ZotBridge keeps a copy of each attachment in a folder on this computer. Your iPad, phone and other computers fetch them over your home Wi-Fi while this computer is on.",
    advantages: ["Easy to set up, nothing else to install", "No account, nothing leaves your home", "No size limit, even for large PDFs"],
    limits: ["Syncs on your home Wi-Fi only", "This computer must be on"],
  },
  {
    id: "local-anywhere",
    category: "local",
    name: "This computer, everywhere",
    status: "available",
    statusNote:
      "Easy to set up, but syncing away from home needs a third-party app, Tailscale, on every device. This computer must stay on to keep the server running; otherwise files can't be downloaded from outside.",
    line: "Your own disk. Devices sync anywhere with the free Tailscale app.",
    setupTime: "10–15 min",
    provider: "local",
    access: "anywhere",
    situation: "You want new PDFs on your iPad anywhere (at work, on the road) while this computer stays on at home.",
    does: "Same as home only, plus Tailscale: a free private, encrypted network between your own devices that gives ZotBridge a secure address working on any network.",
    advantages: ["Works at home and away, with one address", "Encrypted, nothing opened to the internet", "No size limit, even for large PDFs"],
    limits: ["Free Tailscale app on every device", "This computer must be on"],
  },
  ...(["OneDrive", "Google Drive", "Dropbox"] as const).map(
    (name): SetupOption => ({
      id: name.toLowerCase().replace(/\s+/g, ""),
      category: "soon",
      name,
      status: "soon",
      statusNote: SOON_WHY,
      line: name === "OneDrive" ? "5 GB free, 1 TB with Microsoft 365." : name === "Google Drive" ? "15 GB free, shared with Gmail." : "2 GB free.",
      provider: "",
      situation: `You already use ${name} and want your PDFs there.`,
      does: `Not available yet. ZotBridge will translate Zotero's requests for ${name} in a later version.`,
      advantages: [`Uses space you may already have in ${name}`],
      limits: ["Not available yet"],
    }),
  ),
];

export function getOption(id: string | undefined): SetupOption | undefined {
  return OPTIONS.find((o) => o.id === id);
}
