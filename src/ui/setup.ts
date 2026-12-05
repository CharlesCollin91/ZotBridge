/**
 * Setup pages: a guided set of steps (choose, safety check, storage, this
 * computer, other devices, finish), then a dashboard. Server-rendered HTML;
 * a few lines of script only add Copy/Show buttons and local times.
 */
import { getProvider, type ProviderInfo } from "../providers";
import { CATEGORIES, OPTIONS, getOption, type SetupOption } from "../options";
import type { Config } from "../config";
import type { ActivityEntry } from "../activity";
import { escapeXml as esc } from "../xml";
import { VERSION } from "../version";
import { SUPPORT_URL } from "../support";

export interface HostInfo {
  /** Host name and port the browser used, e.g. "zotbridge-me.workers.dev" or "localhost:8787". */
  host: string;
  /** Running on the user's computer (src/node.ts). */
  local: boolean;
  https: boolean;
  /** Local mode: addresses other devices on the home network can use. */
  lanUrls: string[];
  /** Local mode on Windows: is "Run on start" on? Undefined when not available. */
  autostart?: boolean;
}

export interface Usage {
  bytes: number;
  attachments: number;
}

export type Msg = { ok: boolean; text: string };

export interface PageState {
  config: Config;
  host: HostInfo;
  usage: Usage | null;
  activity: ActivityEntry[];
  msg?: Msg;
  /** When this ZotBridge started. */
  startedAt?: Date;
  /** Local mode: free space on the disk of the files folder. */
  diskFree?: number | null;
}

// ------------------------------------------------------------------ steps

export const STEP_TITLES = ["Choose", "Safety check", "Folder", "This computer", "Other devices", "Finish"];

/** Online options (Koofr...): Zotero connects to them directly; ZotBridge only guides. */
function isDirect(o: SetupOption | undefined): boolean {
  return o?.category === "online";
}

function stepTitles(config: Config): string[] {
  return isDirect(getOption(config.choice)) ? STEP_TITLES.map((t, i) => (i === 2 ? "Account" : t)) : STEP_TITLES;
}

/** Tick 9: "I have my account and app password" (online options, step 3). */
const ACCOUNT_TICK = 9;
const SAFETY_TICKS = [1, 2, 3, 4];

function ticked(config: Config, n: number): boolean {
  return (config.checklist ?? []).includes(n);
}

/** Is step n (1-6) open, given what is done so far? */
export function stepUnlocked(config: Config, n: number): boolean {
  const option = getOption(config.choice);
  if (n <= 1) return true;
  if (!option || option.status === "soon") return false;
  if (n === 2) return true;
  const safe = config.noMigration || SAFETY_TICKS.every((t) => ticked(config, t));
  if (n === 3) return safe;
  const storageReady = safe && (isDirect(option) ? ticked(config, ACCOUNT_TICK) : config.provider?.id === option.provider);
  if (n === 4) return storageReady;
  if (n === 5) return storageReady && ticked(config, 5);
  return storageReady && ticked(config, 5) && ticked(config, 6) && ticked(config, 7);
}

/** The step to show when none is asked: the first one not finished yet. */
export function currentStep(config: Config): number {
  let n = 1;
  while (n < 6 && stepUnlocked(config, n + 1)) n++;
  return n;
}

// ------------------------------------------------------------------ page frame

const STYLE = `
:root{--bg:#F4F3EF;--card:#FFFFFF;--soft:#F7F6F3;--ink:#1B1B1F;--text:#3F3F46;--muted:#5E5E66;--line:#E2E0DA;--line2:#EDEBE6;
--accent:#1E46C7;--accent-soft:#EEF2FF;--ok:#17633A;--ok-bg:#E7F5EC;--ok-dot:#1F8A4C;--warn:#7A4A00;--warn-bg:#FFF1DC;--bad:#8A1C1C;--bad-bg:#FDE7E7;--dark:#1B1B1F;
--adv:#2E7D32;--adv-bg:#EAF7E4;--lim:#B45309;--lim-bg:#FFF3E6}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--card:#1E1E22;--soft:#26262B;--ink:#F2F2F4;--text:#D0D0D6;--muted:#A5A5AE;--line:#34343A;--line2:#2C2C31;
--accent:#8FA8FF;--accent-soft:#232A45;--ok:#7FD6A0;--ok-bg:#1C3326;--warn:#F2C46B;--warn-bg:#3A2F14;--bad:#FF9C9C;--bad-bg:#3D1E1E;--dark:#2A2A30;
--adv:#8EDB8A;--adv-bg:#1E3320;--lim:#F5B26B;--lim-bg:#3A2A17}
.btn:not(.light):not(.ghost){color:#0E1530}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:var(--accent)}
header.top{background:var(--card);border-bottom:1px solid var(--line)}
.wrap{max-width:1120px;margin:0 auto;padding:14px 28px}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:14px;justify-content:space-between}
.brand{display:flex;align-items:center;gap:12px;text-decoration:none;color:var(--ink)}
.brand b{display:block;font-size:21px}.brand small{color:var(--muted);font-size:12px}
.pill{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:99px;font-size:13px;font-weight:600}
.pill.ok{background:var(--ok-bg);color:var(--ok)}.pill.off{background:var(--soft);color:var(--muted)}.pill.mode{background:var(--accent-soft);color:var(--accent)}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}
main{max-width:1120px;margin:0 auto;padding:24px 28px 64px;display:flex;flex-direction:column;gap:24px}
.eyebrow{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
h1{margin:2px 0 0;font-size:28px;line-height:1.2}h2{margin:0;font-size:21px}h3{margin:0;font-size:18px}h4{margin:16px 0 4px;font-size:15px}
.lead{color:var(--text);font-size:16px;margin:6px 0 0}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 20px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:600 15px system-ui,sans-serif;text-decoration:none;cursor:pointer}
.btn.ghost{background:var(--card);color:var(--ink);border:1px solid var(--line);font-weight:500}
.btn[disabled]{opacity:.45;cursor:not-allowed}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:22px}
.help{color:var(--text);font-size:14px;margin:8px 0 0}
.msg{padding:12px 16px;border-radius:12px;font-weight:500;margin:0}.msg.ok{background:var(--ok-bg);color:var(--ok)}.msg.err{background:var(--bad-bg);color:var(--bad)}
label{display:block;font-weight:600;font-size:14px;margin:14px 0 6px}
input[type=text],input[type=password],input[type=url]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:9px;background:var(--soft);color:var(--ink);font:15px system-ui,sans-serif}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0 12px}
code{font:500 14px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;word-break:break-all}
.mini{min-height:34px;padding:0 12px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:500 13px system-ui,sans-serif;cursor:pointer}
.scroll{overflow-x:auto}
.keep{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 16px}
.switch{position:relative;display:inline-flex;align-items:center;gap:8px;margin:0;cursor:pointer;font-weight:600}
.switch input{position:absolute;opacity:0;width:34px;height:20px;margin:0;cursor:pointer}
.switch .track{width:34px;height:20px;border-radius:99px;background:var(--line);position:relative;transition:background .2s}
.switch .track::after{content:"";position:absolute;top:3px;left:3px;width:14px;height:14px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:left .2s}
.switch input:checked+.track{background:var(--ok-dot)}.switch input:checked+.track::after{left:17px}
.switch input:focus-visible+.track{outline:2px solid var(--accent);outline-offset:2px}
.pill.todo{background:var(--warn-bg);color:var(--warn);text-decoration:none;animation:todo 2.4s ease-in-out infinite}
@keyframes todo{0%,100%{box-shadow:0 0 0 0 rgba(214,140,30,0)}50%{box-shadow:0 0 0 5px rgba(214,140,30,.28)}}
@media (prefers-reduced-motion:reduce){.pill.todo{animation:none}}
.pwchange{flex:none}.pwchange[open]{flex-basis:100%}.pwchange summary{display:inline-flex;align-items:center;list-style:none;width:max-content}.pwchange summary::-webkit-details-marker{display:none}.pwchange form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}.pwchange input{flex:1 1 220px;width:auto}
footer{max-width:1120px;margin:0 auto;padding:0 28px 40px;color:var(--muted);font-size:13px}
.progress{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 20px 14px}
.progress-top{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:14px;font-size:13px;color:var(--muted)}
.progress-top b{color:var(--ink);font-weight:600}
.stepper{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(6,1fr)}
.stepper li{position:relative;display:flex;justify-content:center}
.stepper li:not(:first-child)::before{content:"";position:absolute;top:15px;left:calc(-50% + 22px);right:calc(50% + 22px);height:2px;border-radius:2px;background:var(--line)}
.stepper li.done::before,.stepper li.cur::before{background:var(--ok-dot)}
.stepper a,.stepper .st{display:flex;flex-direction:column;align-items:center;gap:8px;text-decoration:none;color:var(--muted);font-size:13px;font-weight:500;text-align:center;padding:0 4px;border-radius:10px}
.stepper a:hover .n{border-color:var(--accent)}
.stepper a:focus-visible{outline:2px solid var(--accent);outline-offset:4px}
.stepper .n{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;border:2px solid var(--line);background:var(--card);font-size:13px;font-weight:700;color:var(--muted);transition:border-color .15s,box-shadow .15s}
.stepper .done .n{background:var(--ok-dot);border-color:var(--ok-dot);color:#fff}
.stepper .done a{color:var(--text)}
.stepper .cur .n{background:var(--accent);border-color:var(--accent);color:#fff;box-shadow:0 0 0 5px var(--accent-soft)}
.stepper .cur a{color:var(--ink);font-weight:600}
.stepper .locked .st{opacity:.55}
.pbar{height:4px;border-radius:99px;background:var(--line2);overflow:hidden;margin-top:16px}.pbar div{height:100%;background:linear-gradient(90deg,var(--ok-dot),var(--accent));border-radius:99px}
@media (max-width:700px){.stepper .lbl{display:none}.stepper .cur .lbl{display:block;position:absolute;top:42px;white-space:nowrap}.pbar{margin-top:40px}}
.cat{display:flex;flex-direction:column;gap:10px}
.cat h2 small{display:block;font-size:14px;font-weight:400;color:var(--text);margin-top:2px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.opt{display:flex;flex-direction:column;gap:8px;padding:16px;border-radius:12px;background:var(--card);border:1px solid var(--line);color:var(--ink);text-decoration:none;min-height:112px}
.opt:hover{border-color:var(--muted)}.opt.sel{border:2px solid var(--accent);padding:15px}.opt.soon{background:var(--soft);opacity:.75}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.opt .line{font-size:14px;color:var(--text)}.opt .time{display:inline-flex;align-items:center;gap:6px;margin-top:auto;font-size:12px;font-weight:600;color:var(--muted)}
.status{position:relative;display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:4px 10px;border-radius:99px;white-space:nowrap;cursor:help}
.status.available{background:var(--ok-bg);color:var(--ok)}.status.waiting{background:var(--warn-bg);color:var(--warn)}.status.soon{background:var(--line2);color:var(--muted)}
.status .tipbox{display:none;position:absolute;top:30px;right:0;width:300px;white-space:normal;background:#1B1B1F;color:#fff;font-size:13px;font-weight:400;line-height:1.45;padding:10px 12px;border-radius:8px;z-index:9;text-align:left}
.status:hover .tipbox,.status:focus .tipbox{display:block}
.pl{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin:12px 0 0;font-size:14px}
.pl>div{border-radius:12px;padding:12px 14px}.pl ul{margin:6px 0 0;padding-left:18px}.pl li{margin:2px 0}
.adv{background:var(--adv-bg)}.adv b{color:var(--adv)}.lim{background:var(--lim-bg)}.lim b{color:var(--lim)}
.more{margin:10px 0 0;font-size:14px;color:var(--text)}.more summary{cursor:pointer;color:var(--accent);font-weight:600;min-height:32px;display:flex;align-items:center}
.more p{margin:6px 0}
.situation{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:4px 18px}
.situation[open]{padding-bottom:16px}
.cmp{border-collapse:collapse;width:100%;min-width:640px;font-size:13px;margin-top:8px}
.cmp th,.cmp td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line2)}.cmp thead th{color:var(--muted);font-weight:600}
.checks{list-style:none;margin:14px 0 0;padding:0;display:flex;flex-direction:column;gap:10px}
.check{display:flex;gap:14px;align-items:flex-start;padding:14px 16px;border-radius:12px;border:1px solid var(--line);background:var(--card)}
.check.done{border-color:var(--ok-dot)}
.box{flex:none;width:30px;height:30px;margin-top:1px;display:grid;place-items:center;border-radius:7px;border:2px solid var(--muted);background:var(--card);cursor:pointer;padding:0}
.check.done .box{background:var(--ok-dot);border-color:var(--ok-dot)}
.path{display:inline-block;font:13px ui-monospace,Menlo,Consolas,monospace;background:var(--soft);border-radius:6px;padding:4px 8px;margin-top:6px}
.next{display:flex;flex-wrap:wrap;align-items:center;gap:12px;justify-content:space-between;margin-top:18px}
.set{display:flex;flex-wrap:wrap;align-items:center;gap:8px 14px;padding:12px 0;border-bottom:1px solid var(--line2)}
.set>span:first-child{width:200px;font-size:14px;color:var(--muted)}.set code{flex:1 1 220px}
.proto{font:600 11px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.05em;padding:2px 7px;border-radius:6px;background:var(--line2);color:var(--muted);margin-right:6px}
.info{background:var(--accent-soft);border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5}
.info ul,.info ol{margin:6px 0 0;padding-left:20px}
.warnbox{background:var(--warn-bg);color:var(--warn);border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.5}
.usage{display:flex;flex-wrap:wrap;gap:18px;align-items:center;background:var(--soft);border-radius:12px;padding:14px 16px;margin-top:14px}
.big{font-size:24px;font-weight:600}
.meter{height:10px;border-radius:99px;background:var(--line);overflow:hidden;flex:1 1 200px}.meter div{height:100%;background:var(--accent)}
.act{display:flex;align-items:center;gap:14px;padding:9px 0;border-bottom:1px solid var(--line2);font-size:14px;min-width:540px}
.act .f{flex:1;min-width:0;display:flex;flex-direction:column}.act .nm{overflow-wrap:anywhere}.act .k{font-size:12px;color:var(--muted)}
.act .t{width:60px;color:var(--muted)}.act .a{width:110px;font-weight:600}.act code{flex:1;font-size:13px}.act .f code{flex:none}.act .s{width:80px;text-align:right;color:var(--muted)}
.chip{font-size:12px;font-weight:600;padding:3px 9px;border-radius:99px;white-space:nowrap}.chip.okc{background:var(--ok-bg);color:var(--ok)}.chip.badc{background:var(--warn-bg);color:var(--warn)}
`;

const SCRIPT = `
document.querySelectorAll('[data-copy]').forEach(function(b){b.addEventListener('click',function(){
navigator.clipboard.writeText(b.getAttribute('data-copy')).then(function(){var t=b.textContent;b.textContent='Copied';setTimeout(function(){b.textContent=t},1500)})})});
document.querySelectorAll('[data-reveal]').forEach(function(b){b.addEventListener('click',function(){
var c=document.getElementById(b.getAttribute('data-reveal'));var shown=c.textContent===c.getAttribute('data-value');
c.textContent=shown?'••••••':c.getAttribute('data-value');b.textContent=shown?'Show':'Hide'})});
document.querySelectorAll('.status').forEach(function(t){t.addEventListener('click',function(e){e.preventDefault()})});
document.querySelectorAll('[data-pick]').forEach(function(b){b.addEventListener('click',function(){
var f=document.getElementById(b.getAttribute('data-pick'));var m=document.getElementById('pick-msg');m.textContent='A folder window opened on this computer. It may be behind this browser.';b.disabled=true;
fetch('/setup/pick-folder',{method:'POST',body:new URLSearchParams({initial:f.value})}).then(function(r){return r.json()}).then(function(j){
if(j.path){f.value=j.path;m.textContent=''}else{m.textContent=j.error||''}}).catch(function(){m.textContent='The folder window could not open. Type or paste the path instead.'}).finally(function(){b.disabled=false})})});
document.querySelectorAll('time[datetime]').forEach(function(t){var d=new Date(t.getAttribute('datetime'));t.textContent=d.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})});
`;

const LOGO = `<svg width="46" height="46" viewBox="0 0 34 34" aria-hidden="true"><rect x="1" y="1" width="32" height="32" rx="9" fill="#1B1B1F" stroke="#6B6B75" stroke-opacity=".5"/><path d="M8 21c3-7 15-7 18 0" stroke="#7EA2FF" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M8 21v4M26 21v4M17 15v10" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>`;
const FOLDER_ICON = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.6l2 2.2h8.4A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/></svg>`;
const CLOCK = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
const CHECK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`;

function page(title: string, body: string): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title><style>${STYLE}</style></head>
<body>${body}<footer>ZotBridge ${VERSION} · free file sync for Zotero · not affiliated with Zotero</footer><script>${SCRIPT}</script></body></html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "same-origin" },
  });
}

const message = (msg?: Msg) => (msg ? `<p class="msg ${msg.ok ? "ok" : "err"}" role="status">${esc(msg.text)}</p>` : "");

function header(config: Config | null, host: HostInfo | null): string {
  const chosen = config ? getOption(config.choice) : undefined;
  const right = config
    ? `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><a class="pill mode" href="/setup/status" style="text-decoration:none">Status</a>${
        chosen && config.setupDone
          ? `<a class="pill ok" href="/setup?step=1" style="text-decoration:none" title="See the setup steps again"><span class="dot"></span>${isDirect(chosen) ? "Set up" : "Running"} · ${esc(chosen.name)}</a>`
          : `<a class="pill todo" href="/setup?step=${currentStep(config)}" title="Setup not finished: continue"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx="1" fill="currentColor"/><rect x="7" y="1.5" width="3" height="9" rx="1" fill="currentColor"/></svg>Setting up · continue</a>`
      }</div>`
    : "";
  return `<header class="top"><div class="wrap bar"><a class="brand" href="/setup">${LOGO}<span><b>ZotBridge</b><small>Free file sync for Zotero</small></span></a>${right}</div></header>`;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

// ------------------------------------------------------------------ online mode: sign in

export function claimPage(msg?: Msg): Response {
  return page(
    "ZotBridge · First setup",
    `${header(null, null)}<main style="max-width:600px">
<div><div class="eyebrow">First setup</div><h1>Welcome to ZotBridge</h1>
<p class="lead">This ZotBridge is on the internet, so its setup page needs a password. Choose one and keep it in your password manager.</p></div>
<div class="card">${message(msg)}<form method="post" action="/setup/claim">
<label for="p1">Setup password (at least 10 characters)</label><input id="p1" name="password" type="password" minlength="10" required autocomplete="new-password">
<label for="p2">Repeat it</label><input id="p2" name="confirm" type="password" minlength="10" required autocomplete="new-password">
<p style="margin:18px 0 0"><button class="btn" type="submit">Create</button></p></form></div></main>`,
  );
}

export function loginPage(msg?: Msg): Response {
  return page(
    "ZotBridge · Sign in",
    `${header(null, null)}<main style="max-width:600px"><div><h1>Sign in</h1><p class="lead">Enter your setup password.</p></div>
<div class="card">${message(msg)}<form method="post" action="/setup/login">
<label for="p">Setup password</label><input id="p" name="password" type="password" required autocomplete="current-password">
<p style="margin:18px 0 0"><button class="btn" type="submit">Sign in</button></p></form>
<details class="more"><summary>Forgot your password?</summary>
<p>No email needed. In your Cloudflare dashboard, open <b>Storage &amp; Databases › KV</b>, open the ZotBridge namespace and delete the entry named <code>config</code>. ZotBridge then starts fresh and asks for a new password. Your files stay where they are; you only choose the storage again.</p></details></div></main>`,
  );
}

export function localOnlyPage(): Response {
  return page(
    "ZotBridge",
    `${header(null, null)}<main style="max-width:600px"><h1>Setup opens on the main computer only</h1>
<p class="lead">For your safety, ZotBridge's setup page only opens on the computer where ZotBridge runs. Other devices only use its sync address in Zotero.</p></main>`,
  );
}

// ------------------------------------------------------------------ shared pieces

function advantagesLimits(adv: string[], lim: string[]): string {
  const list = (items: string[]) => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
  return `<div class="pl"><div class="adv"><b>Advantages</b>${list(adv)}</div><div class="lim"><b>Limits</b>${list(lim)}</div></div>`;
}

function learnMore(o: SetupOption): string {
  return `<details class="more"><summary>Learn more</summary><p><b>Your situation:</b> ${esc(o.situation)}</p><p><b>What it does:</b> ${esc(o.does)}</p></details>`;
}

const STATUS_LABEL: Record<string, string> = { available: "Available", waiting: "Waiting list", soon: "Coming soon" };

function statusChip(o: SetupOption): string {
  return `<span class="status ${o.status}" tabindex="0" role="note" aria-label="${esc(STATUS_LABEL[o.status] + ". " + o.statusNote)}"><span class="dot"></span>${STATUS_LABEL[o.status]}<span class="tipbox" aria-hidden="true">${esc(o.statusNote)}</span></span>`;
}

function stepper(config: Config, current: number): string {
  const titles = stepTitles(config);
  const reached = config.setupDone ? 6 : currentStep(config) - 1; // steps completed
  const pct = Math.round((reached / 6) * 100);
  const items = titles
    .map((t, i) => {
      const n = i + 1;
      const open = stepUnlocked(config, n);
      const done = n < currentStep(config) || (n === 6 && Boolean(config.setupDone));
      const cls = n === current ? "cur" : done ? "done" : open ? "" : "locked";
      const mark = done && n !== current ? CHECK : String(n);
      const inner = `<span class="n">${mark}</span><span class="lbl">${esc(t)}</span>`;
      return `<li class="${cls}">${
        open ? `<a href="/setup?step=${n}"${n === current ? ' aria-current="step"' : ""}>${inner}</a>` : `<span class="st" aria-disabled="true">${inner}</span>`
      }</li>`;
    })
    .join("");
  return `<nav class="progress" aria-label="Setup steps"><div class="progress-top"><span>Step <b>${current}</b> of 6 · ${esc(titles[current - 1])}</span><span>${pct}% done</span></div>
<ol class="stepper">${items}</ol><div class="pbar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Setup progress"><div style="width:${Math.max(pct, 2)}%"></div></div></nav>`;
}

function tickItem(config: Config, n: number, step: number, title: string, body: string, path?: string, extra = ""): string {
  const d = ticked(config, n);
  return `<li class="check${d ? " done" : ""}" id="tick-${n}"><form method="post" action="/setup/tick"><input type="hidden" name="n" value="${n}"><input type="hidden" name="step" value="${step}">
<button class="box" type="submit" aria-pressed="${d}" aria-label="${d ? "Mark as not done" : "Mark as done"}: ${esc(title)}">${d ? CHECK : ""}</button></form>
<div style="flex:1;min-width:0"><b>${esc(title)}</b><p class="help" style="margin:4px 0 0">${body}</p>${path ? `<span class="path">${esc(path)}</span>` : ""}${extra}</div></li>`;
}

function nextButton(config: Config, step: number, label = "Continue"): string {
  const open = stepUnlocked(config, step + 1);
  return open
    ? `<a class="btn" href="/setup?step=${step + 1}">${esc(label)}</a>`
    : `<button class="btn" type="button" disabled>${esc(label)}</button>`;
}

function urlRow(label: string, proto: string, value: string): string {
  return `<div class="set"><span>${esc(label)}</span><code><span class="proto">${proto}</span>${esc(value)}</code><button type="button" class="mini" data-copy="${esc(value)}">Copy</button></div>`;
}

function credRows(config: Config, back = "/setup"): string {
  const pw = config.davPassword ?? "";
  return `<div class="set"><span>Username</span><code>${esc(config.davUser)}</code><button type="button" class="mini" data-copy="${esc(config.davUser)}">Copy</button></div>
<div class="set"><span>Password</span><code id="pw" data-value="${esc(pw)}">••••••</code><button type="button" class="mini" data-reveal="pw">Show</button><button type="button" class="mini" data-copy="${esc(pw)}">Copy</button>
<details class="pwchange"><summary class="mini">Change</summary>
<form method="post" action="/setup/password"><input type="hidden" name="back" value="${esc(back)}">
<input type="text" name="password" minlength="5" autocomplete="off" spellcheck="false" placeholder="New password (5 characters or more)" aria-label="New password">
<button type="submit" class="mini">Save</button>
<span class="help" style="margin:0">Leave empty to get a new random one. Every device that already uses ZotBridge will need the new password.</span></form></details></div>`;
}

function usageLine(p: ProviderInfo | undefined, usage: Usage | null): string {
  if (!p) return "";
  const limit = p.freeGB ? p.freeGB * 1024 ** 3 : null;
  const pct = limit && usage ? Math.min(100, Math.max(1, Math.round((usage.bytes / limit) * 100))) : null;
  return `<div class="usage"><div><div class="big">${usage ? formatBytes(usage.bytes) : "?"}${limit ? ` <small style="font-size:14px;color:var(--muted)">of ${p.freeGB} GB</small>` : ""}</div>
<div style="font-size:13px;color:var(--muted)">${usage ? `${usage.attachments} attachment${usage.attachments === 1 ? "" : "s"} in ${esc(p.name)}` : "Could not read the storage right now."}</div></div>
${pct !== null ? `<div class="meter" role="img" aria-label="${pct}% used"><div style="width:${pct}%"></div></div>` : ""}<a class="mini" style="display:inline-flex;align-items:center;text-decoration:none" href="">Refresh</a></div>`;
}

function activityBlock(activity: ActivityEntry[]): string {
  if (!activity.length) return `<p class="help" style="margin:0">Nothing yet. Uploads, downloads and errors appear here when Zotero syncs.</p>`;
  return `<div class="scroll">${activity
    .map((a) => {
      const okish = a.status < 400;
      const label = a.status === 413 ? "Too large" : okish ? "OK" : `Error ${a.status}`;
      return `<div class="act"><span class="t"><time datetime="${a.at.toISOString()}">${a.at.toISOString().slice(11, 16)}</time></span><span class="a">${esc(a.action)}</span><span class="f">${a.name ? `<span class="nm">${esc(a.name)}</span><code class="k">${esc(a.file)}</code>` : `<code>${esc(a.file)}</code>`}</span><span class="s">${a.bytes !== null ? formatBytes(a.bytes) : ""}</span><span class="chip ${okish ? "okc" : "badc"}">${label}</span></div>`;
    })
    .join("")}</div>`;
}

/** Big "Learn more": why ZotBridge exists and what is possible today. */
function situationBlock(): string {
  const rows: string[][] = [
    ["Koofr", "10 GB", "No", "Yes", "None", "5–10 min"],
    ["InfiniCLOUD (waiting list)", "20 GB", "No", "Yes", "None", "5–10 min"],
    ["This computer, home only", "Your disk", "Yes", "No", "None", "10 min"],
    ["This computer, everywhere (Tailscale)", "Your disk", "Yes", "Yes", "None", "10–15 min"],
    ["OneDrive, Google Drive, Dropbox", "5 / 15 / 2 GB", "Coming soon", "Coming soon", "100 MB online", "Coming soon"],
  ];
  const table = `<div class="scroll"><table class="cmp"><thead><tr><th>Option</th><th>Free space</th><th>Main computer must be on</th><th>Works away from home</th><th>Limit per PDF</th><th>Setup time</th></tr></thead><tbody>${rows
    .map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join("")}</tr>`)
    .join("")}</tbody></table></div>`;
  return `<details class="more situation"><summary>Learn more: how Zotero syncs files, and which option to pick</summary>
<h4>The situation</h4>
<p>Zotero syncs your references, notes and annotations through zotero.org, for free. For attachment files (PDFs) it accepts only two things: its paid Zotero Storage, or a <b>WebDAV</b> server. WebDAV is the only free way, and it is what ZotBridge gives Zotero.</p>
<h4>The perfect option does not exist yet</h4>
<p>It would be free, unlimited, reachable from anywhere, working with your computer off, with no extra account and no size limit. Today every option gives up at least one of these:</p>${table}
<h4>About OneDrive, Google Drive and Dropbox</h4>
<p>They don't speak WebDAV, so Zotero can't use them directly; ZotBridge will translate for them later. <b>Never put Zotero's own data folder</b> (the one holding zotero.sqlite) in OneDrive, Google Drive or Dropbox: they write over the database while Zotero is open and can corrupt your library. ZotBridge's own file folder only holds finished files, so syncing it with those apps as a backup is safe.</p>
</details>`;
}

// ------------------------------------------------------------------ the steps

function step1(s: PageState, lookAt: string | undefined): string {
  const { config, host } = s;
  const selected = getOption(lookAt ?? config.choice);
  const cats = CATEGORIES.map((c) => {
    const opts = OPTIONS.filter((o) => o.category === c.id);
    const unavailable = c.id === "local" && !host.local;
    return `<section class="cat"><h2>${esc(c.title)}<small>${esc(unavailable ? "Available when ZotBridge runs on your own computer (local mode)." : c.subtitle)}</small></h2>
<div class="grid">${opts
      .map(
        (o) => `<a class="opt${o.id === selected?.id ? " sel" : ""}${o.status === "soon" || unavailable ? " soon" : ""}" href="/setup?step=1&amp;o=${o.id}#details">
<span class="row"><b style="font-size:16px">${esc(o.name)}</b>${statusChip(o)}</span><span class="line">${esc(o.line)}</span>${o.setupTime ? `<span class="time">${CLOCK}Setup: ${esc(o.setupTime)}</span>` : ""}</a>`,
      )
      .join("")}</div></section>`;
  }).join("");
  const blocked = selected && (selected.status === "soon" || (selected.category === "local" && !host.local));
  const details = selected
    ? `<div class="card" id="details"><div class="row"><h2>${esc(selected.name)}</h2>${statusChip(selected)}</div>${selected.setupTime ? `<p class="help" style="display:flex;align-items:center;gap:6px;margin:6px 0 0">${CLOCK}Setup time: about ${esc(selected.setupTime)}</p>` : ""}${learnMore(selected)}${advantagesLimits(selected.advantages, selected.limits)}
<div class="next"><span class="help" style="margin:0">${config.choice === selected.id ? "This is your current choice." : ""}</span>${
        blocked
          ? `<button class="btn" type="button" disabled>Not available yet</button>`
          : `<form method="post" action="/setup/choose"><input type="hidden" name="o" value="${selected.id}"><button class="btn" type="submit">Continue with ${esc(selected.name)}</button></form>`
      }</div></div>`
    : `<div class="card" id="details"><p class="help" style="margin:0">Pick an option above to see its advantages and limits.</p></div>`;
  return `<div><h1>Where should your Zotero files go?</h1>
<p class="lead">Pick one option. Hover a status to see what it means.</p></div>
${situationBlock()}${cats}${details}`;
}

/** Sub-steps a, b, c... inside a safety tick. */
function subSteps(items: string[], type: "a" | "1" = "a"): string {
  return `<ol type="${type}" class="help" style="margin:8px 0 0;padding-left:22px;line-height:1.6">${items.map((i) => `<li style="margin:0 0 8px">${i}</li>`).join("")}</ol>`;
}

function step2(s: PageState): string {
  const { config } = s;
  const winPath = "%USERPROFILE%\\Zotero";
  return `<div><h1>Safety check</h1>
<ul class="lead" style="padding-left:22px;margin:6px 0 0"><li>Before doing anything, let's make sure no PDF can be lost.</li><li>Tick each step when done.</li></ul></div>
<div class="info"><b>Only your attached files need care</b> (PDFs, EPUBs, snapshots). Everything else in Zotero (references, notes, annotations, tags, collections) syncs through your free zotero.org account and stays safe.</div>
<div class="card">
<form method="post" action="/setup/nomigration"><label style="display:flex;gap:10px;align-items:center;margin:0;font-weight:500"><input type="checkbox" name="on" value="1" ${config.noMigration ? "checked" : ""} onchange="this.form.submit()" style="width:20px;height:20px"> I don't use Zotero's cloud storage feature (skip these steps)</label><noscript><button class="mini" type="submit">Apply</button></noscript></form>
${
  config.noMigration
    ? `<p class="help">Steps skipped. Your references, notes and annotations are not affected either way.</p>`
    : `<ol class="checks">
${tickItem(config, 1, 2, "1. Check your other devices", "A PDF added on an iPad, a phone or another computer reaches this computer through Zotero Storage. Sync each device once so nothing stays behind. No need to download files on them.", undefined, subSteps([
  `<b>On each other device</b> (iPad, phone, other computer): open Zotero and let it sync until it stops.`,
  `<b>Leave their settings as they are</b> for now. You switch them in step 5.`,
]))}
${tickItem(config, 2, 2, "2. Download every PDF on this computer", "This computer sends every file to your new storage, so it must have them all first.", undefined, subSteps([
  `<b>Open Zotero</b>, then:<br><span class="path">Edit › Settings › Account › File Syncing › Download files: at sync time</span>`,
  `<b>Click the sync button</b> (round arrows, top right of Zotero) and <b>wait until it stops turning.</b>`,
]))}
${tickItem(config, 3, 2, "3. Back up your Zotero data folder", "Now that every PDF is on this computer, this copy holds your whole library. If anything goes wrong, it brings everything back.", undefined, subSteps([
  `<b>Find the folder.</b> Open Zotero, then:<br><span class="path">Edit › Settings › Advanced › Files and Folders › Show Data Directory</span>
<div style="margin-top:6px">Usually <code class="path" style="margin:0">${winPath}</code> <button type="button" class="mini" data-copy="${winPath}">Copy</button> on Windows (paste it in the File Explorer address bar), <code>~/Zotero</code> on Mac.</div>`,
  `<b>Close Zotero</b>, so nothing changes while you copy.`,
  `<b>Copy the whole folder</b> (not only zotero.sqlite) to another place as a backup: another drive, an external disk or a USB key.`,
]))}
${tickItem(config, 4, 2, "4. Know that group libraries stay on Zotero Storage", "WebDAV covers My Library only. PDFs in group libraries keep using Zotero Storage.")}
</ol>`
}
<div class="next"><span></span>${nextButton(config, 2)}</div></div>
<div class="warnbox"><b>Regarding OneDrive, Dropbox or Google Drive:</b> never move Zotero's own data folder into them. They can corrupt its database. Your references and annotations always stay safe on zotero.org.</div>`;
}

function storageForm(o: SetupOption, p: ProviderInfo, config: Config): string {
  const hidden = `<input type="hidden" name="id" value="${p.id}">`;
  if (p.kind === "local") {
    const current = config.provider?.id === "local" ? config.provider.folder : "";
    return `<p class="help" style="margin-top:0">Pick a disk with enough free space for your library. The folder is created if it doesn't exist.</p>
<div class="info" style="margin-top:12px"><b>Why a second copy?</b> Zotero Storage also keeps its own copy of every file, on Zotero's servers. With this option, that copy lives in this folder instead (one .zip per attachment), separate from Zotero's data folder. It is not a new library, and it doubles as a backup.</div>
<form method="post" action="/setup/provider">${hidden}
<label for="f">Folder on this computer</label>
<div style="display:flex;gap:8px"><input id="f" name="folder" type="text" required value="${esc(current ?? "")}" placeholder="F:\\ZoteroFiles" style="flex:1">
<button type="button" class="btn ghost" data-pick="f" title="Browse folders" aria-label="Browse folders on this computer" style="padding:0 14px">${FOLDER_ICON}</button></div>
<p class="help" id="pick-msg" role="status" style="min-height:1.5em"></p>
<p style="margin:16px 0 0"><button class="btn" type="submit">Save and test</button></p></form>`;
  }
  const current = config.provider?.id === p.id ? config.provider.webdav : undefined;
  const signup = p.signupUrl ? ` <a href="${esc(p.signupUrl)}" target="_blank" rel="noopener">Create a free account</a>.` : "";
  return `<p class="help">${esc(p.help)}${signup}</p>
<form method="post" action="/setup/provider">${hidden}
<label for="u">WebDAV address</label><input id="u" name="url" type="url" required value="${esc(current?.url ?? p.defaultUrl ?? "")}" placeholder="${esc(p.urlPlaceholder ?? "")}">
<div class="two"><div><label for="n">${esc(p.usernameLabel ?? "Username")}</label><input id="n" name="username" type="text" required autocomplete="off" value="${esc(current?.username ?? "")}"></div>
<div><label for="w">${esc(p.passwordLabel ?? "Password")}</label><input id="w" name="password" type="password" ${current ? "" : "required"} autocomplete="off" placeholder="${current ? "Unchanged" : ""}"></div></div>
<p style="margin:16px 0 0"><button class="btn" type="submit">Save and test</button></p></form>`;
}

interface DirectGuide {
  account: string[];
  tickTitle: string;
  address: { value?: string; text?: string };
  username: string;
  password: string;
  check: string;
}

function directGuide(o: SetupOption): DirectGuide {
  if (o.id === "koofr") {
    return {
      account: [
        `<b>Create a free account</b> at <a href="https://koofr.eu/" target="_blank" rel="noopener">koofr.eu</a>. No credit card.`,
        `<b>Create an app password for Zotero.</b> In Koofr (on the web), click your profile picture, then:<br><span class="path">Preferences › Password › App passwords › Generate new password</span><br>Name it "Zotero" and copy the password it gives you.`,
      ],
      tickTitle: "I have my Koofr email and app password",
      address: { value: "app.koofr.net/dav/Koofr" },
      username: "Your Koofr email",
      password: "The app password from step 3 (not your Koofr password)",
      check: `In Koofr (on the web), a folder named "zotero" fills with .zip files, about one per PDF.`,
    };
  }
  if (o.id === "infinicloud") {
    return {
      account: [
        `<b>Create a free account</b> at <a href="https://infini-cloud.net/en/" target="_blank" rel="noopener">infini-cloud.net</a>. New accounts may wait on a waiting list.`,
        `<b>Turn on Apps Connection.</b> In InfiniCLOUD (on the web):<br><span class="path">My Page › Apps Connection › Turn on Apps Connection › Turn on</span><br>Note the WebDAV Connection URL, the Connection ID and the Apps Password. The Apps Password is shown only once; if you lose it, reissue it and wait a few minutes before using the new one.`,
      ],
      tickTitle: "I have my Connection URL, Connection ID and Apps Password",
      address: { text: "Your WebDAV Connection URL, without https:// (like xxxx.teracloud.jp/dav/ or xxxx.infini-cloud.net/dav/)" },
      username: "Your Connection ID (your InfiniCLOUD user ID, case-sensitive)",
      password: "Your Apps Password",
      check: `In InfiniCLOUD (on the web), a folder named "zotero" fills with .zip files, about one per PDF.`,
    };
  }
  return {
    account: [`<b>Get from your server</b> (Nextcloud, NAS, hosting): its WebDAV address, a username and a password. On Nextcloud, use an app password (Settings › Security).`],
    tickTitle: "I have my WebDAV address, username and password",
    address: { text: "Your server's WebDAV address, without https://" },
    username: "Your username",
    password: "Your password (or app password)",
    check: `On your server, a folder named "zotero" fills with .zip files, about one per PDF.`,
  };
}

function directSettings(g: DirectGuide): string {
  const addr = g.address.value
    ? `<div class="set"><span>Address</span><code>${esc(g.address.value)}</code><button type="button" class="mini" data-copy="${esc(g.address.value)}">Copy</button></div>`
    : `<div class="set"><span>Address</span><code>${esc(g.address.text ?? "")}</code></div>`;
  return `<div class="set"><span>Protocol</span><code>https</code></div>${addr}
<div class="set"><span>Username</span><code>${esc(g.username)}</code></div>
<div class="set"><span>Password</span><code>${esc(g.password)}</code></div>`;
}

function step3Direct(s: PageState): string {
  const { config } = s;
  const o = getOption(config.choice)!;
  const g = directGuide(o);
  return `<div><h1>Your ${esc(o.name)} account</h1>
<p class="lead"><b>${esc(o.name)} is where your Zotero files will be kept, like Zotero Storage.</b><br>Zotero connects to it directly: nothing else to install.</p></div>
<div class="card">${subSteps(g.account)}
<ol class="checks">${tickItem(config, ACCOUNT_TICK, 3, g.tickTitle, "You enter them in Zotero in the next step.")}</ol>
<div class="next"><a class="btn ghost" href="/setup?step=1">Change option</a>${nextButton(config, 3)}</div></div>`;
}

function step4Direct(s: PageState): string {
  const { config } = s;
  const o = getOption(config.choice)!;
  const g = directGuide(o);
  return `<div><h1>New Zotero storage (${esc(o.name)})</h1></div>
<div class="card">${subSteps([
    `<b>Fill in Zotero's fields.</b> Open Zotero, then:<br><span class="path">Edit › Settings › Account › File Syncing</span>, under <b>Sync attachment files in My Library using</b>, choose <b>WebDAV</b> and enter:${directSettings(g)}`,
    `<b>Click Verify Server.</b> Zotero says the "zotero" folder doesn't exist and offers to create it: accept.`,
    `<b>Click the sync button</b> (round arrows, top right of Zotero) and <b>wait until it stops turning.</b> Zotero sends every PDF once.`,
  ], "1")}
<ol class="checks">${tickItem(config, 5, 4, "Check when uploading is done", esc(g.check))}</ol>
<div class="next"><a class="btn ghost" href="/setup?step=3">Back</a>${nextButton(config, 4)}</div></div>`;
}

function step5Direct(s: PageState): string {
  const { config } = s;
  const o = getOption(config.choice)!;
  const g = directGuide(o);
  return `<div><h1>Your other devices</h1>
<p class="lead">Give every other device (tablet, phone, laptop, PC…) the same ${esc(o.name)} settings. Never leave one device on Zotero Storage.</p></div>
<div class="card">${directSettings(g)}
${subSteps([
    `<b>On the iPad or phone:</b> open the Zotero app, then:<br><span class="path">Settings › Account › File Syncing › WebDAV</span><br>Enter the settings above and verify.`,
    `<b>On another computer:</b> open Zotero, then:<br><span class="path">Edit › Settings › Account › File Syncing › WebDAV</span><br>Enter the settings above and click Verify Server.`,
  ])}
<ol class="checks">
${tickItem(config, 6, 5, "Every other device uses the same storage", "Each iPad, phone and computer has been switched and verified.")}
${tickItem(config, 7, 5, "Final test", "Add a PDF here in Zotero, sync, then open it on the iPad or phone. If it opens, everything works.")}
</ol>
<div class="next"><a class="btn ghost" href="/setup?step=4">Back</a>${nextButton(config, 5)}</div></div>`;
}

function step3(s: PageState): string {
  const { config } = s;
  const o = getOption(config.choice)!;
  const p = getProvider(o.provider)!;
  const ready = config.provider?.id === o.provider;
  return `<div><h1>${o.category === "local" ? "Choose the folder where ZotBridge keeps your files" : `Connect your ${esc(o.name)} account`}</h1>
<p class="lead">Like the Zotero Storage feature, ZotBridge will keep your files in a folder on your computer.</p></div>
<div class="card">${storageForm(o, p, config)}${ready ? `<p class="msg ok" style="margin-top:16px">Connected and tested.</p>` : ""}
<div class="next"><a class="btn ghost" href="/setup?step=1">Change option</a>${nextButton(config, 3)}</div></div>`;
}

function step4(s: PageState): string {
  const { config, host, usage, activity } = s;
  const p = getProvider(config.provider?.id);
  return `<div><h1>New Zotero storage (WebDAV)</h1>
<p class="lead">ZotBridge is now a small WebDAV server on this computer. Tell Zotero to use it instead of Zotero Storage.</p></div>
<div class="card">${subSteps(
    [
      `<b>Fill in Zotero's fields.</b> Open Zotero, then:<br><span class="path">Edit › Settings › Account › File Syncing</span>, under <b>Sync attachment files in My Library using</b>, choose <b>WebDAV</b> and enter:
${urlRow("Address", host.local ? "http" : "https", `${host.host}/dav`)}${credRows(config, "/setup?step=4")}
<details class="more"><summary>Where do the username and password come from?</summary>
<p>They are made up by ZotBridge, so only your own Zotero can use it. Nobody else on your network can read your files.</p></details>`,
      `<b>Click Verify Server.</b> Zotero says the "zotero" folder doesn't exist and offers to create it: accept.`,
      `<b>Click the sync button</b> (round arrows, top right of Zotero) and <b>wait until it stops turning.</b> Zotero sends every PDF once. The count below grows as files arrive.`,
    ],
    "1",
  )}
${usageLine(p, usage)}
<ol class="checks">${tickItem(config, 5, 4, "Check when uploading is done", "Zotero's sync button stopped turning, and the count above matches roughly your number of PDFs.")}</ol>
<div class="next"><a class="btn ghost" href="/setup?step=3">Back</a>${nextButton(config, 4)}</div></div>
<div class="card"><h3>Recent activity</h3><div style="margin-top:10px">${activityBlock(activity)}</div></div>
${keepRunning(host, "/setup?step=4")}`;
}

/** Local mode: ZotBridge must keep running; on Windows, offer "Run on start". */
function keepRunning(host: HostInfo, back: string): string {
  if (!host.local) return "";
  const toggle =
    host.autostart === undefined
      ? ""
      : `<form method="post" action="/setup/autostart" style="margin:0"><input type="hidden" name="back" value="${esc(back)}">
<label class="switch" title="${host.autostart ? "On" : "Off"}: start ZotBridge when Windows starts"><input type="checkbox" name="on" value="1" role="switch" ${host.autostart ? "checked" : ""} onchange="this.form.submit()" aria-label="Keep ZotBridge running: start it when Windows starts"><span class="track"></span></label>
<noscript><button class="mini" type="submit">Apply</button></noscript></form>`;
  const note = toggle ? "start it with Windows; its icon sits next to the clock" : "it is the server for your other devices";
  return `<div class="info keep">${toggle}<span><b>Keep ZotBridge running</b> <span class="help" style="margin:0">· ${note}</span></span></div>`;
}

function tailscaleSteps(config: Config): string {
  const cmd = "tailscale serve --bg 8787";
  const remote = config.remoteUrl ? config.remoteUrl.replace(/^https:\/\//, "") + "/dav" : null;
  return subSteps(
    [
      `<b>Install Tailscale on this computer:</b> <a href="https://tailscale.com/download" target="_blank" rel="noopener">tailscale.com/download</a> (free for personal, non-commercial use).`,
      `<b>Open the Tailscale app and sign in</b> (with a Google, Microsoft or GitHub account, for example). Its icon appears next to the clock.`,
      `<b>Add this computer to your Tailscale network:</b> when Tailscale asks whether to connect this device, accept. This computer then joins your own private network.`,
      `<b>Open a Command Prompt:</b> press the Windows key, type <b>cmd</b>, then press Enter. (On a Mac: open Terminal.)`,
      `<b>Run these commands:</b>${subSteps([
        `Type or paste <code>${cmd}</code> <button type="button" class="mini" data-copy="${cmd}">Copy</button> and press Enter.`,
        `The first time, it says <i>"Serve is not enabled on your tailnet"</i> with a link. <b>Copy that link into your browser</b>, <b>select both options</b> (Serve and HTTPS) and click <b>Enable</b>. Then come back and run the command again: it shows an address like <code>https://my-pc.tail1234.ts.net</code>.`,
        `Paste that address here:<form method="post" action="/setup/remote" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><input type="text" name="remote" value="${esc(config.remoteUrl ?? "")}" placeholder="https://my-pc.tail1234.ts.net" style="flex:1 1 240px" aria-label="Tailscale address"><button class="btn" type="submit">Save</button></form>`,
      ])}`,
      `<b>Change the settings on all your other devices using Zotero</b> (iPad, phone, other computer):${
        remote
          ? subSteps([
              `Install Tailscale, sign in with the <b>same account</b> and accept to connect the device. Keep it connected.`,
              `In Zotero: on iPad and phone, open the Zotero app › Settings › Account › File Syncing; on a computer, Edit › Settings › Account › File Syncing. Choose <b>WebDAV</b> and enter:${urlRow("Address", "https", remote)}${credRows(config, "/setup?step=5")}`,
            ])
          : `<p class="help" style="margin:4px 0 0">Save the address above first: the settings for your devices appear here.</p>`
      }`,
    ],
    "1",
  );
}

function step5(s: PageState): string {
  const { config, host } = s;
  const o = getOption(config.choice)!;
  const lan = host.lanUrls.map((u) => u.replace(/^https?:\/\//, "") + "/dav");
  let how = "";
  if (o.category === "local" && o.access === "home") {
    how = lan.length
      ? `${urlRow("Address (home Wi-Fi)", "http", lan[0])}${lan.slice(1).map((u) => urlRow("Other network card", "http", u)).join("")}${credRows(config, "/setup?step=5")}
<div class="info" style="margin-top:14px"><b>On the iPad or phone</b> (open the Zotero app › Settings › Account › File Syncing › WebDAV): choose <b>http</b>, enter the address above, the username and the password. When iOS asks to let Zotero find devices on your local network, tap <b>Allow</b>.<br><b>On another computer at home:</b> same settings in Zotero › Edit › Settings › Account.</div>`
      : `<p class="msg err">No home network address found. Is this computer connected to Wi-Fi or Ethernet?</p>`;
  } else if (o.category === "local" && o.access === "anywhere") {
    how = tailscaleSteps(config);
  } else if (config.provider?.webdav) {
    const direct = config.provider.webdav.url.replace(/^https?:\/\//, "");
    how = `<p class="help" style="margin-top:0">Your other devices can connect to ${esc(o.name)} <b>directly</b>. That way they keep syncing even when this computer is off, and they see the same files.</p>
${urlRow(`Address (${o.name} directly)`, config.provider.webdav.url.startsWith("http:") ? "http" : "https", direct)}
<div class="set"><span>Username and password</span><code>Your ${esc(o.name)} login (${esc(config.provider.webdav.username)}) and the app password you used in step 3</code></div>
<div class="info" style="margin-top:14px">On the iPad or phone: open the Zotero app › Settings › Account › File Syncing › WebDAV. On another computer: open Zotero › Edit › Settings › Account.</div>`;
  } else {
    how = `${urlRow("Address", "https", `${host.host}/dav`)}${credRows(config, "/setup?step=5")}`;
  }
  return `<div><h1>Your other devices</h1>
<p class="lead">Give every other device (tablet, phone, laptop, PC…) the same storage. Never leave one device on Zotero Storage.</p></div>
<div class="card">${how}
<ol class="checks">
${tickItem(config, 6, 5, "Every other device uses the same storage", "Each iPad, phone and computer has been switched. Zotero verified the server on each one.")}
${tickItem(config, 7, 5, "Final test", "Add a PDF here in Zotero, sync, then open it on the iPad or phone. If it opens, everything works.")}
</ol>
<div class="next"><a class="btn ghost" href="/setup?step=4">Back</a>${nextButton(config, 5)}</div></div>`;
}

/** "If you enjoy ZotBridge, consider buying me a coffee", when a link is set in src/support.ts. */
function coffee(): string {
  if (!SUPPORT_URL) return "";
  return `<div class="info" style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><span style="font-size:22px" aria-hidden="true">☕</span><span style="flex:1 1 240px">If you enjoy ZotBridge, consider buying me a coffee. It keeps the project free for everyone.</span><a class="btn" style="background:#FFDD00;color:#111" href="${esc(SUPPORT_URL)}" target="_blank" rel="noopener">☕ Buy me a coffee</a></div>`;
}

function step6(s: PageState): string {
  const { config, host } = s;
  const canFinish = config.noMigration || ticked(config, 8);
  const o = getOption(config.choice);
  const where = o?.access === "anywhere" ? "wherever you are" : "on your home Wi-Fi";
  const remember =
    o?.category === "local"
      ? `<div class="warnbox"><b>Remember:</b> ZotBridge must keep running on this computer, and this computer must be on, so your devices can sync ${where}.</div>${keepRunning(host, "/setup?step=6")}`
      : "";
  return `<div><h1>Finish</h1>
<p class="lead">Everything works. ${config.noMigration ? "" : "Only now, stop paying for Zotero Storage."}</p>${
    isDirect(getOption(config.choice)) ? `<p class="help">Zotero now talks to ${esc(getOption(config.choice)!.name)} directly: you don't need to keep ZotBridge open.</p>` : ""
  }</div>
${remember}
<div class="card">${
    config.noMigration
      ? ""
      : `<ol class="checks" style="margin-top:0">${tickItem(config, 8, 6, "Turn off Zotero Storage renewal", "On zotero.org, turn off automatic renewal. Your files stay on Zotero Storage until the plan ends, which is a safety net.", "In your browser: zotero.org › sign in › Settings › Storage")}</ol>`
  }
<div class="next"><a class="btn ghost" href="/setup?step=5">Back</a><form method="post" action="/setup/finish"><button class="btn" type="submit" ${canFinish ? "" : "disabled"}>Finish</button></form></div></div>
${coffee()}`;
}

export function wizardPage(s: PageState, step: number, lookAt?: string): Response {
  const direct = isDirect(getOption(s.config.choice));
  const body = (direct ? [step1, step2, step3Direct, step4Direct, step5Direct, step6] : [step1, step2, step3, step4, step5, step6])[step - 1];
  const content = step === 1 ? step1(s, lookAt) : (body as (p: PageState) => string)(s);
  return page(`ZotBridge · ${stepTitles(s.config)[step - 1]}`, `${header(s.config, s.host)}<main>${stepper(s.config, step)}${message(s.msg)}${content}</main>`);
}

// ------------------------------------------------------------------ dashboard (after setup)

function timeAgo(d: Date): string {
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}

function statusRow(label: string, value: string): string {
  return `<div class="set"><span>${esc(label)}</span><div style="flex:1 1 260px">${value}</div></div>`;
}

/**
 * Status: what ZotBridge syncs with, whether it runs, the addresses and
 * password for Zotero, recent activity, and "Run on start". Also the page
 * shown at /setup once the setup steps are finished.
 */
export function statusPage(s: PageState): Response {
  const { config, host, usage, activity } = s;
  const o = getOption(config.choice);
  const p = getProvider(config.provider?.id);
  const direct = isDirect(o);
  const step = currentStep(config);
  const last = activity[0];
  const warnings: string[] = [];

  const rows: string[] = [];
  rows.push(
    statusRow(
      "State",
      direct
        ? `<span class="chip okc">Not needed</span> Zotero talks to ${esc(o!.name)} directly. You can close ZotBridge.`
        : config.provider
          ? `<span class="chip okc">Running</span>${s.startedAt ? ` since <time datetime="${s.startedAt.toISOString()}">${s.startedAt.toISOString().slice(11, 16)}</time>` : ""}`
          : `<span class="chip badc">No storage yet</span>`,
    ),
  );
  rows.push(statusRow("Sync method used", o ? `<b>${esc(o.name)}</b>` : `Nothing chosen yet`));
  if (!direct && p?.kind === "local" && config.provider?.folder) {
    rows.push(statusRow("Folder", `<code>${esc(config.provider.folder)}</code>${s.diskFree != null ? ` <span class="help" style="margin:0">· ${formatBytes(s.diskFree)} free on this disk</span>` : ""}`));
    if (s.diskFree != null && s.diskFree < 2 * 1024 ** 3) warnings.push("Less than 2 GB free on the disk of your files folder.");
  }
  if (!direct && config.provider) {
    rows.push(statusRow("Files", usage ? `${formatBytes(usage.bytes)} · ${usage.attachments} attachment${usage.attachments === 1 ? "" : "s"}` : "Could not read the storage right now."));
    rows.push(statusRow("Last activity", last ? `${esc(last.action)} <time datetime="${last.at.toISOString()}">${last.at.toISOString().slice(11, 16)}</time> (${timeAgo(last.at)})` : "Nothing since ZotBridge started"));
  }
  rows.push(
    statusRow(
      "Setup",
      config.setupDone ? `<span class="chip okc">Finished</span>` : `<span class="chip badc">Not finished</span> <a href="/setup?step=${step}">Continue at step ${step}: ${esc(stepTitles(config)[step - 1])}</a>`,
    ),
  );
  rows.push(statusRow("Version", `ZotBridge ${VERSION}`));
  if (o?.access === "anywhere" && !config.remoteUrl) warnings.push("Your Tailscale address is not saved yet (step 5): devices away from home can't sync.");
  if (host.local && o?.access === "home" && !host.lanUrls.length) warnings.push("No home network address found. Is this computer connected to Wi-Fi or Ethernet?");

  let settings = "";
  if (direct) {
    settings = `<div class="card"><h3>Zotero settings for a new device</h3><div style="margin-top:6px">${directSettings(directGuide(o!))}</div></div>`;
  } else if (config.provider) {
    const lan = host.lanUrls.map((u) => u.replace(/^https?:\/\//, "") + "/dav");
    const remote = config.remoteUrl ? config.remoteUrl.replace(/^https:\/\//, "") + "/dav" : null;
    const addresses =
      urlRow("Zotero on this computer", host.local ? "http" : "https", `${host.host}/dav`) +
      (host.local && o?.access === "home" && lan[0] ? urlRow("Your other devices (home Wi-Fi)", "http", lan[0]) : "") +
      (host.local && o?.access === "anywhere" && remote ? urlRow("Your other devices (Tailscale)", "https", remote) : "");
    settings = `<div class="card"><h3>Zotero settings for your devices</h3><div style="margin-top:6px">${addresses}${credRows(config, "/setup/status")}</div></div>`;
  }

  return page(
    "ZotBridge · Status",
    `${header(config, host)}<main>${message(s.msg)}
${!direct && host.local ? keepRunning(host, "/setup/status") : ""}
<div class="row" style="flex-wrap:wrap"><div><h1>Status</h1></div>
<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn ghost" href="/setup/status">Refresh</a><a class="btn ghost" href="/setup?step=1">Setup steps</a><form method="post" action="/setup/restart"><button class="btn ghost" type="submit">Change option or storage</button></form></div></div>
${warnings.map((w) => `<div class="warnbox">${esc(w)}</div>`).join("")}
<div class="card">${rows.join("")}</div>
${settings}
${!direct && config.provider ? `<div class="card"><h3>Recent activity</h3><div style="margin-top:10px">${activityBlock(activity)}</div></div>` : ""}
${coffee()}
${host.local ? "" : `<form method="post" action="/setup/logout"><button class="btn ghost" type="submit">Sign out</button></form>`}</main>`,
  );
}

/** Once the setup steps are finished, /setup shows the Status page. */
export const dashboardPage = statusPage;

export function notFound(): Response {
  return new Response("Not found", { status: 404 });
}
