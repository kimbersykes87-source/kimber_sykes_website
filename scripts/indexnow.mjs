/**
 * After a deploy, tell IndexNow (Bing, and the other engines that share it) about every URL in
 * the sitemap, so changes are picked up quickly. Never fails the deploy: errors are only logged.
 * The key file is public/510c8e6e5ca8321b15757582512f8d33.txt, served at https://kimbersykes.com/510c8e6e5ca8321b15757582512f8d33.txt.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const KEY = "510c8e6e5ca8321b15757582512f8d33";
const HOST = "kimbersykes.com";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

async function main() {
  const sitemap = fs.readFileSync(path.join(root, "out", "sitemap.xml"), "utf8");
  const urlList = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  if (!urlList.length) return console.log("indexnow: no URLs in out/sitemap.xml, skipped");
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: HOST, key: KEY, keyLocation: `https://${HOST}/${KEY}.txt`, urlList }),
  });
  console.log(`indexnow: submitted ${urlList.length} URLs, HTTP ${res.status}`);
}

main().catch((err) => console.log("indexnow: failed, deploy unaffected:", err.message));
