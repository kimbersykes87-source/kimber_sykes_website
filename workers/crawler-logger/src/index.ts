/**
 * Log-only edge proxy: match AI crawler User-Agents, INSERT into D1, then forward to the Pages origin.
 * Deploy with a Workers route on your hostname (e.g. www.example.com/*) so traffic hits this Worker before Pages.
 *
 * Human page views are logged AFTER the origin responds, and only when:
 *   - the response is a 200 HTML document,
 *   - the request looks like a real browser navigation (Mozilla UA, Accept: text/html,
 *     Sec-Fetch-Dest "document" when the browser sends it),
 *   - the path is not an API call, dotfile, or known scanner probe,
 *   - the request is not from the site owner (ks_self cookie).
 * Everything rejected is counted in filtered_visits by reason, so the report can show it.
 *
 * Unique visitors: visitor_id = SHA-256(salt + UTC date + IP + UA), truncated. No cookie,
 * not reversible, and it changes every day, so it cannot track people across days.
 *
 * @see https://developers.cloudflare.com/workers/configuration/routing/routes/
 */
export interface Env {
  DB: D1Database;
  /** Full origin of the Pages host, e.g. https://kimber-sykes-site.pages.dev — no trailing slash */
  PAGES_ORIGIN: string;
  /** Secret salt for the daily visitor hash (wrangler secret put VISITOR_SALT). */
  VISITOR_SALT?: string;
  /** Secret for the owner opt-out URL /_ks?k=... (wrangler secret put OWNER_KEY). */
  OWNER_KEY?: string;
}

import { AI_CRAWLER_BOT_NAMES } from "../../../lib/ai-crawlers";

const BOTS = AI_CRAWLER_BOT_NAMES;

type CfGeo = {
  country?: string;
  city?: string;
  region?: string;
  asn?: number;
  asOrganization?: string;
};

/**
 * Hosting / cloud networks. Traffic from these is a machine, not a person on a laptop.
 * A person on a commercial VPN can land here too; that is why the JavaScript beacon
 * below is the headline number and this is only a filter on the edge count.
 */
const DATACENTER_ASNS = new Set<number>([
  16509, 14618, 39111, 8987, // Amazon / AWS
  15169, 396982, 19527, // Google
  8075, 8068, 8069, 12076, // Microsoft / Azure
  16276, 35540, // OVH
  24940, 213230, 212317, // Hetzner
  14061, // DigitalOcean
  63949, 20473, // Akamai (Linode) / Vultr-Choopa
  45102, 37963, // Alibaba
  132203, 45090, // Tencent
  9009, 3223, // M247 / Voxility
  51167, 40021, // Contabo / NForce
  12876, // Scaleway
  60781, // LeaseWeb
  31898, // Oracle Cloud
  60068, 212238, // Datacamp / CDN77
  53667, 62904, 396507, // FranTech / Eonix
]);

const DATACENTER_ORG_RE =
  /(amazon|aws|google\s?(cloud|llc)|microsoft|azure|ovh|hetzner|digitalocean|linode|vultr|choopa|alibaba|tencent|huawei\s?cloud|oracle|scaleway|leaseweb|contabo|ionos|hostinger|godaddy|namecheap|bluehost|dreamhost|rackspace|equinix|digital\s?realty|colo|data\s?cent|datacent|hosting|host|vps|server[s]?|cloud|cdn|m247|zenlayer|psychz|quadranet|servermania|worldstream|serverius)/i;

/**
 * Where a visit came from. Checked in order: a tagged link wins (utm_source / ref / src),
 * then no referrer at all (typed, bookmark, or a link from a desktop email or chat app),
 * then the referring site.
 */
const AI_REFERRERS =
  /(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|claude\.ai|anthropic\.com|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|you\.com|poe\.com|meta\.ai|grok\.com|x\.ai|phind\.com|mistral\.ai)$/i;

const SEARCH_REFERRERS =
  /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.yahoo\.[a-z.]+|ecosia\.org|search\.brave\.com|baidu\.com|yandex\.[a-z.]+|startpage\.com|qwant\.com|naver\.com)$/i;

const SOCIAL_REFERRERS =
  /(^|\.)(linkedin\.com|lnkd\.in|instagram\.com|facebook\.com|fb\.me|t\.co|twitter\.com|x\.com|reddit\.com|youtube\.com|tiktok\.com|pinterest\.[a-z.]+|threads\.net|telegram\.org|t\.me|whatsapp\.com|vimeo\.com|medium\.com|substack\.com)$/i;

const MAIL_REFERRERS =
  /(^|\.)(mail\.google\.com|outlook\.(live|office|office365)\.com|outlook\.com|mail\.yahoo\.com|mail\.proton(mail)?\.me|proton\.me|superhuman\.com|hey\.com|zoho\.com)$/i;

function classifySource(referrer: string, search: string, host: string): {
  source: string;
  refHost: string;
  tag: string;
} {
  let tag = "";
  try {
    const params = new URLSearchParams(search || "");
    tag = (params.get("utm_source") || params.get("ref") || params.get("src") || "").slice(0, 40);
  } catch {
    tag = "";
  }

  let refHost = "";
  if (referrer) {
    try {
      refHost = new URL(referrer).hostname.replace(/^www\./, "").toLowerCase();
    } catch {
      refHost = "";
    }
  }

  if (tag) return { source: `Tagged link: ${tag}`, refHost, tag };
  if (!refHost) return { source: "Direct (typed, bookmark or app link)", refHost, tag };
  if (refHost === host || refHost === `www.${host}` || host.endsWith(refHost)) {
    return { source: "Internal", refHost, tag };
  }
  // Order matters: mail.google.com also ends in google.com, and gemini.google.com is AI.
  if (AI_REFERRERS.test(refHost)) return { source: "AI assistant", refHost, tag };
  if (MAIL_REFERRERS.test(refHost)) return { source: "Webmail link", refHost, tag };
  if (SEARCH_REFERRERS.test(refHost)) return { source: "Search engine", refHost, tag };
  if (SOCIAL_REFERRERS.test(refHost)) return { source: "Social / messaging", refHost, tag };
  return { source: "Other website", refHost, tag };
}

function isDatacenterNetwork(cf: CfGeo | undefined): boolean {
  if (!cf) return false;
  if (typeof cf.asn === "number" && DATACENTER_ASNS.has(cf.asn)) return true;
  const org = cf.asOrganization ?? "";
  return org ? DATACENTER_ORG_RE.test(org) : false;
}

/**
 * Visit tiers for beacon views:
 *   human     - a real interaction happened, enough active time, no automation flag
 *   uncertain - the page rendered but nothing above was true (no interaction, too short,
 *               or an automation flag was present). Counted separately, never as a person.
 *   bot       - what the edge filters already catch (UA, hosting network, probe paths);
 *               those requests never reach the beacon at all.
 * A Direct landing with no interaction is Uncertain by this rule whatever its length,
 * and anything under MIN_HUMAN_MS is Uncertain even with an interaction.
 */
const MIN_HUMAN_MS = 3000;

/** Flags that, on their own, hold a visit at Uncertain. nogl / vpodd are recorded only. */
const AUTOMATION_FLAGS = ["wd", "nolang", "vp0", "swgl"];

/** The flags this update should be judged on: the new string if sent, else what is stored. */
const MERGED_FLAGS_SQL = "CASE WHEN ?3 <> '' THEN ?3 ELSE COALESCE(flags, '') END";

/** SQL: true when the flags expression contains any automation flag. */
function hasAutomationFlagSql(expr: string): string {
  return AUTOMATION_FLAGS.map((f) => `instr(',' || ${expr} || ',', ',${f},') > 0`).join(" OR ");
}

const KNOWN_FLAGS = [...AUTOMATION_FLAGS, "nogl", "vpodd"];

function cleanFlags(raw: string): string {
  return raw
    .split(",")
    .map((f) => f.trim().toLowerCase())
    .filter((f) => KNOWN_FLAGS.includes(f))
    .slice(0, 6)
    .join(",");
}

const CANONICAL_HOST = "kimbersykes.com";
/**
 * Owner opt-out. Visit https://kimbersykes.com/_ks?k=<OWNER_KEY> once in each browser you use
 * and that browser stops being counted anywhere for five years; add &off=1 to undo it.
 * The older ?ks_self=1 / ?ks_self=0 on any page still works.
 */
const SELF_COOKIE = "ks_self";
const SELF_PATH = "/_ks";
const SELF_MAX_AGE = 5 * 365 * 24 * 60 * 60;

function selfCookie(on: boolean): string {
  return `${SELF_COOKIE}=${on ? "1" : ""}; Path=/; Max-Age=${on ? SELF_MAX_AGE : 0}; Secure; SameSite=Lax`;
}

function selfPage(on: boolean): Response {
  const body = `<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex">
<title>Analytics</title><body style="font:16px system-ui;margin:3rem auto;max-width:28rem;padding:0 1rem;">
<h1 style="font-size:18px;">${on ? "This browser is excluded" : "This browser is counted again"}</h1>
<p>${on ? "Your visits from this browser will not appear in the weekly report." : "Visits from this browser will appear in the weekly report again."}</p>
</body>`;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie": selfCookie(on),
    },
  });
}

function detectBot(userAgent: string): string | null {
  if (!userAgent) return null;
  for (const { needle, name } of BOTS) {
    if (userAgent.includes(needle)) return name;
  }
  return null;
}

/** Non-browser or generic automated traffic not matched as a named AI bot. */
function isAutomatedUa(userAgent: string): boolean {
  if (!userAgent.trim()) return true;
  if (!userAgent.startsWith("Mozilla/")) return true;
  return /bot|crawl|spider|slurp|preview|scan|monitor|uptime|check|fetch|facebookexternalhit|wget|curl|python|java\/|go-http|okhttp|axios|node-fetch|undici|libwww|httpclient|headless|phantom|puppeteer|playwright|selenium|semrush|ahrefs|petalbot|dotbot|mj12|zgrab|masscan|nuclei|censys|bytespider/i.test(
    userAgent,
  );
}

/** Paths that are never a real page on this site (scanner probes, dotfiles, API, server scripts). */
function isProbePath(p: string): boolean {
  const lower = p.toLowerCase();
  if (lower.startsWith("/api/")) return true;
  if (/(^|\/)\./.test(lower)) return true; // any dotfile or dot-dir: /.env, /.git/config, /app/.env
  if (/\.(php\d?|asp|aspx|jsp|cgi|env|ini|sql|bak|old|save|zip|tar|gz|rar|7z|log|yml|yaml|conf|config)$/i.test(lower)) return true;
  if (/^\/(wp-|wordpress|xmlrpc|cgi-bin|phpmyadmin|pma|admin|administrator|vendor|actuator|server-status|owa|autodiscover|boaform|hnap1)/.test(lower)) return true;
  return false;
}

function isStaticAsset(p: string): boolean {
  if (p.startsWith("/_next/")) return true;
  if (p.startsWith("/images/")) return true;
  if (p === "/favicon.svg" || p.endsWith(".ico")) return true;
  return /\.(jpg|jpeg|png|gif|webp|avif|svg|css|js|mjs|map|woff2?|ttf|txt|xml|json|pdf|webmanifest)$/i.test(p);
}

function hasCookie(request: Request, name: string, value: string): boolean {
  const raw = request.headers.get("Cookie") ?? "";
  return raw.split(/;\s*/).some((c) => c === `${name}=${value}`);
}

async function visitorId(salt: string, day: string, ip: string, ua: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}|${day}|${ip}|${ua}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest).slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

type HumanDecision =
  | { log: true; browserConfirmed: boolean }
  | { log: false; reason: string | null; detail?: string }; // reason null = not a page request, don't record

/** Pre-response checks. Returns a filter reason, or null if it may be a human page view. */
function preCheck(request: Request, url: URL, ua: string, cf: CfGeo | undefined): HumanDecision | null {
  if (request.method !== "GET") return { log: false, reason: null };
  const p = url.pathname;
  if (isStaticAsset(p)) return { log: false, reason: null };
  if (isProbePath(p)) return { log: false, reason: "probe_path" };
  if (hasCookie(request, SELF_COOKIE, "1") || url.searchParams.has(SELF_COOKIE)) {
    return { log: false, reason: "self" };
  }
  if (isAutomatedUa(ua)) return { log: false, reason: ua.trim() ? "automated_ua" : "no_ua" };
  if (isDatacenterNetwork(cf)) return { log: false, reason: "datacenter", detail: cf?.asOrganization ?? String(cf?.asn ?? "") };
  const accept = request.headers.get("Accept") ?? "";
  if (!accept.includes("text/html")) return { log: false, reason: "not_html_accept" };
  const dest = request.headers.get("Sec-Fetch-Dest");
  if (dest && dest !== "document") return { log: false, reason: "not_document" };
  return null;
}


/**
 * Beacon: the page runs this after it renders, so only a browser that executes
 * JavaScript and actually shows the page is counted. Injected into every HTML
 * response below, so the site itself needs no change.
 *
 * It also hooks the History API (pushState / replaceState / popstate), because this
 * is a Next.js app: clicking a link swaps the page without a new document load, and
 * without this only the landing page would ever be counted. Repeats of the same path
 * within 2 seconds are ignored so one navigation cannot double-count.
 *
 * Engagement + automation flags: the script no longer bails out on navigator.webdriver.
 * It records an interaction flag (i) the first time a real person scrolls, moves a pointer
 * more than 8px, taps, clicks, scrolls the wheel or types, and a comma-separated flags string
 * (f): wd (navigator.webdriver), nolang (empty navigator.languages), vp0 / vpodd (zero or tiny
 * viewport), swgl (SwiftShader / llvmpipe / software WebGL renderer), nogl (no WebGL at all).
 * Nothing is blocked on these: the server uses them to tier the visit.
 *
 * Active time: each view gets a random id and counts only seconds where the tab is
 * visible, the window has focus, and there was input in the last 15 seconds (so quiet reading counts), capped
 * at 30 minutes. The total is sent when the page is hidden, left or navigated away
 * from (and once a minute for long reads), and updates that view's row.
 */
const BEACON_PATH = "/api/pv";
const BEACON_SCRIPT = `<script>(function(){try{var P="${BEACON_PATH}",IDLE=15e3,CAP=18e5,cur=null,active=false,last=0,idle=0,inter=0,px=null,FL=null;
function flags(){if(FL!==null)return FL;var f=[];try{
if(navigator.webdriver)f.push("wd");
if(!navigator.languages||!navigator.languages.length)f.push("nolang");
var w=window.innerWidth||0,h=window.innerHeight||0;
if(w<1||h<1)f.push("vp0");else if(w<320||h<320)f.push("vpodd");
var c=document.createElement("canvas"),g=null;try{g=c.getContext("webgl")||c.getContext("experimental-webgl")}catch(e){}
if(!g){f.push("nogl")}else{var x=g.getExtension("WEBGL_debug_renderer_info"),r=x?String(g.getParameter(x.UNMASKED_RENDERER_WEBGL)||""):"";
if(/swiftshader|llvmpipe|software\s*rasterizer|mesa\s*offscreen/i.test(r))f.push("swgl")}
}catch(e){}FL=f.join(",");return FL}
function post(o){try{var b=JSON.stringify(o);if(navigator.sendBeacon){navigator.sendBeacon(P,new Blob([b],{type:"application/json"}))}else{fetch(P,{method:"POST",body:b,keepalive:true,headers:{"Content-Type":"application/json"}})}}catch(e){}}
function engaged(){return document.visibilityState==="visible"&&document.hasFocus()&&Date.now()-idle<IDLE}
function tick(){var n=Date.now();if(cur&&active){cur.ms+=n-last;if(cur.ms>CAP)cur.ms=CAP}last=n;active=engaged()}
function flush(final){if(!cur)return;tick();var ms=Math.round(cur.ms);if((ms>=1000&&ms!==cur.sent)||(inter&&!cur.si)){cur.sent=ms;cur.si=inter;post({v:cur.id,t:ms,i:inter,f:flags()})}if(final)cur=null}
function start(path){if(cur&&cur.path===path&&Date.now()-cur.at<2e3)return;var first=!cur;flush(true);var id=Date.now().toString(36)+Math.random().toString(36).slice(2,10);cur={id:id,path:path,ms:0,at:Date.now(),si:0};idle=last=Date.now();active=engaged();var m={p:path,v:id,f:flags(),i:inter};if(first){m.r=document.referrer||"";m.q=location.search||""}post(m)}
function later(){setTimeout(function(){if(document.visibilityState==="visible")start(location.pathname)},600)}
function mark(){if(!inter){inter=1;if(cur)flush(false)}}
function wake(){idle=Date.now();tick()}
function onMove(e){wake();if(px===null){px=[e.clientX||0,e.clientY||0];return}var dx=(e.clientX||0)-px[0],dy=(e.clientY||0)-px[1];if(dx*dx+dy*dy>64)mark()}
addEventListener("mousemove",onMove,{passive:true});addEventListener("pointermove",onMove,{passive:true});
["keydown","scroll","click","touchstart","wheel"].forEach(function(e){addEventListener(e,function(){wake();mark()},{passive:true})});
addEventListener("focus",wake);addEventListener("blur",tick);
addEventListener("visibilitychange",function(){tick();if(document.visibilityState==="visible"){wake();if(!cur)later()}else{flush(false)}});
addEventListener("pagehide",function(){flush(true)});
setInterval(tick,1e3);setInterval(function(){flush(false)},6e4);
["pushState","replaceState"].forEach(function(m){var o=history[m];history[m]=function(){var r=o.apply(this,arguments);later();return r}});
addEventListener("popstate",later);addEventListener("hashchange",later);
if(document.visibilityState==="visible")later()}catch(e){}})();</script>`;

class BeaconInjector {
  element(el: Element) {
    el.append(BEACON_SCRIPT, { html: true });
  }
}

async function handleBeacon(
  request: Request,
  url: URL,
  env: Env,
  ctx: ExecutionContext,
  cf: CfGeo | undefined,
  ua: string,
): Promise<Response> {
  const noContent = new Response(null, { status: 204 });
  if (request.method !== "POST") return new Response("Not found", { status: 404 });

  // Only accept a beacon the site itself sent, from a browser we would have counted anyway.
  const site = request.headers.get("Sec-Fetch-Site");
  if (site && site !== "same-origin") return noContent;
  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).hostname !== url.hostname) return noContent;
  if (hasCookie(request, SELF_COOKIE, "1")) return noContent;
  if (isAutomatedUa(ua) || detectBot(ua) || isDatacenterNetwork(cf)) return noContent;

  let body: {
    p?: unknown;
    v?: unknown;
    t?: unknown;
    r?: unknown;
    q?: unknown;
    i?: unknown;
    f?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return noContent;
  }

  const interacted = body.i === 1 || body.i === true ? 1 : 0;
  const flags = typeof body.f === "string" ? cleanFlags(body.f) : "";

  const viewId =
    typeof body.v === "string" && /^[a-z0-9]{8,32}$/.test(body.v) ? body.v : null;
  if (!viewId) return noContent;

  // Active-time / engagement update for a view already logged. Recomputes the tier from
  // the merged values: interaction sticks once seen, flags are kept, active time only grows.
  if (typeof body.t === "number" && Number.isFinite(body.t)) {
    const activeMs = Math.min(Math.max(Math.round(body.t), 0), 1_800_000);
    ctx.waitUntil(
      env.DB.prepare(
        `UPDATE beacon_views SET
           active_ms = MAX(COALESCE(active_ms, 0), ?1),
           interacted = CASE WHEN ?2 = 1 THEN 1 ELSE COALESCE(interacted, 0) END,
           flags = CASE WHEN ?3 <> '' THEN ?3 ELSE flags END,
           tier = CASE
             WHEN ${hasAutomationFlagSql(MERGED_FLAGS_SQL)} THEN 'uncertain'
             WHEN (CASE WHEN ?2 = 1 THEN 1 ELSE COALESCE(interacted, 0) END) = 1
                  AND MAX(COALESCE(active_ms, 0), ?1) >= ?4 THEN 'human'
             ELSE 'uncertain'
           END
         WHERE view_id = ?5`,
      )
        .bind(activeMs, interacted, flags, MIN_HUMAN_MS, viewId)
        .run()
        .catch((e) => console.error("crawler-logger beacon update failed:", e)),
    );
    return noContent;
  }

  let path = "/";
  if (typeof body.p === "string" && body.p.startsWith("/")) path = body.p.slice(0, 200);
  else return noContent;
  if (isProbePath(path) || isStaticAsset(path)) return noContent;

  const referrer = typeof body.r === "string" ? body.r.slice(0, 300) : "";
  const search = typeof body.q === "string" ? body.q.slice(0, 300) : "";
  const { source, refHost, tag } = classifySource(referrer, search, url.hostname);

  const ts = new Date().toISOString();
  const ip = request.headers.get("CF-Connecting-IP") ?? "";
  ctx.waitUntil(
    visitorId(env.VISITOR_SALT ?? "", ts.slice(0, 10), ip, ua)
      .then((vid) =>
        env.DB.prepare(
          "INSERT INTO beacon_views (ts, path, country, city, region, visitor_id, view_id, source, ref_host, tag, interacted, flags, tier) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
          .bind(
            ts,
            path,
            cf?.country ?? "",
            cf?.city ?? "",
            cf?.region ?? "",
            vid,
            viewId,
            source,
            refHost,
            tag,
            interacted,
            flags,
            // A fresh view has no time on it yet, so it starts Uncertain and is promoted
            // to Human by the first update that carries an interaction and enough time.
            "uncertain",
          )
          .run(),
      )
      .catch((e) => console.error("crawler-logger beacon insert failed:", e)),
  );
  return noContent;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.hostname === `www.${CANONICAL_HOST}`) {
      const apex = new URL(url.pathname + url.search, `https://${CANONICAL_HOST}`);
      return Response.redirect(apex.toString(), 301);
    }

    if (url.pathname === SELF_PATH) {
      const key = env.OWNER_KEY?.trim();
      const given = url.searchParams.get("k") ?? "";
      if (!key || given !== key) return new Response("Not found", { status: 404 });
      return selfPage(url.searchParams.get("off") !== "1");
    }

    const ua = request.headers.get("User-Agent") ?? "";
    const bot = detectBot(ua);

    if (url.pathname === BEACON_PATH) {
      return handleBeacon(request, url, env, ctx, request.cf as unknown as CfGeo | undefined, ua);
    }

    const pathWithQuery = url.pathname + url.search;
    const ts = new Date().toISOString();
    const cf = request.cf as unknown as CfGeo | undefined;
    const country = cf?.country ?? "";
    const city = cf?.city ?? "";
    const region = cf?.region ?? "";

    if (bot) {
      ctx.waitUntil(
        env.DB.prepare(
          "INSERT INTO crawler_visits (ts, bot_name, path, country) VALUES (?, ?, ?, ?)",
        )
          .bind(ts, bot, pathWithQuery, country)
          .run()
          .catch((e) => console.error("crawler-logger D1 insert failed:", e)),
      );
    }

    const base = (env.PAGES_ORIGIN.endsWith("/") ? env.PAGES_ORIGIN.slice(0, -1) : env.PAGES_ORIGIN);
    const pagesOrigin = new URL(base);
    const targetUrl = new URL(url.pathname + url.search, `${pagesOrigin.origin}/`);

    const outHeaders = new Headers();
    for (const [key, value] of request.headers.entries()) {
      if (key.toLowerCase() === "host") continue;
      outHeaders.set(key, value);
    }
    outHeaders.set("Host", pagesOrigin.host);

    let response = await fetch(
      new Request(targetUrl.toString(), {
        method: request.method,
        headers: outHeaders,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
        redirect: "manual",
      }),
    );

    if ((response.headers.get("Content-Type") ?? "").includes("text/html") && response.status === 200) {
      response = new HTMLRewriter().on("body", new BeaconInjector()).transform(response);
    }

    // Owner opt-out: ?ks_self=1 sets a 1-year cookie, ?ks_self=0 clears it.
    const selfParam = url.searchParams.get(SELF_COOKIE);
    if (selfParam === "1" || selfParam === "0") {
      response = new Response(response.body, response);
      response.headers.append("Set-Cookie", selfCookie(selfParam === "1"));
    }

    if (bot) return response;

    let decision = preCheck(request, url, ua, cf);
    if (!decision) {
      const type = response.headers.get("Content-Type") ?? "";
      if (response.status !== 200) decision = { log: false, reason: `status_${response.status}` };
      else if (!type.includes("text/html")) decision = { log: false, reason: null };
      else decision = { log: true, browserConfirmed: request.headers.get("Sec-Fetch-Dest") === "document" };
    }

    if (decision.log) {
      const browserConfirmed = decision.browserConfirmed ? 1 : 0;
      const ip = request.headers.get("CF-Connecting-IP") ?? "";
      ctx.waitUntil(
        visitorId(env.VISITOR_SALT ?? "", ts.slice(0, 10), ip, ua)
          .then((vid) =>
            env.DB.prepare(
              "INSERT INTO human_visits (ts, path, country, city, region, visitor_id, browser_confirmed) VALUES (?, ?, ?, ?, ?, ?, ?)",
            )
              .bind(ts, pathWithQuery, country, city, region, vid, browserConfirmed)
              .run(),
          )
          .catch((e) => console.error("crawler-logger human_visits insert failed:", e)),
      );
    } else if (decision.reason) {
      const reason = decision.reason;
      const detail = (decision.detail ?? "").slice(0, 80);
      ctx.waitUntil(
        env.DB.prepare("INSERT INTO filtered_visits (ts, reason, detail) VALUES (?, ?, ?)")
          .bind(ts, reason, detail)
          .run()
          .catch((e) => console.error("crawler-logger filtered_visits insert failed:", e)),
      );
    }

    return response;
  },
};
