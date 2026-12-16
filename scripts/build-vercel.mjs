#!/usr/bin/env node
/**
 * Prepares two clean directories for Vercel from public/:
 *   1. .vercel_public/       -> Static Edge CDN outputDirectory (assets, _next/static, mirror media, manifest.json)
 *   2. .vercel_server_data/  -> Minimal bundle for api/page.mjs (HTML pages, _next/data/*.json, mirror-manifest.json)
 *
 * Keeping HTML pages out of .vercel_public/ ensures Vercel's CDN does not
 * bypass api/page.mjs for routes like / or /apostas, preserving auth/anon
 * page switching, dynamic parent-route fallbacks, and URL rewriting.
 */
import fs from "node:fs";
import path from "node:path";
import { DEVTOOL_GUARD, DEVTOOL_PATCH, patchAppJs } from "../lib/clone.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const PUBLIC_DIR = path.join(ROOT, "public");
const VERCEL_PUBLIC = path.join(ROOT, ".vercel_public");
const VERCEL_SERVER_DATA = path.join(ROOT, ".vercel_server_data");
const DISABLE_DEVTOOL = process.env.CLONE_DISABLE_DEVTOOL === "1";

function resetDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyFileEnsuringDir(src, dest, transform = null) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (transform) {
    const buf = fs.readFileSync(src);
    fs.writeFileSync(dest, transform(buf, src));
  } else {
    fs.copyFileSync(src, dest);
  }
}

function walkFiles(dir, base = dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, base, acc);
    } else if (entry.isFile()) {
      acc.push({ full, rel: path.relative(base, full).split(path.sep).join("/") });
    }
  }
  return acc;
}

const maybePatchJs = (buf, filePath) => {
  if (!filePath.endsWith(".js")) return buf;
  let text = buf.toString("utf8");
  text = patchAppJs(text);
  if (text.includes(DEVTOOL_GUARD)) {
    text = text.replaceAll(DEVTOOL_GUARD, DEVTOOL_PATCH);
  }
  return Buffer.from(text, "utf8");
};

function main() {
  if (!fs.existsSync(PUBLIC_DIR)) {
    throw new Error(`Missing public directory at ${PUBLIC_DIR}`);
  }

  resetDir(VERCEL_PUBLIC);
  resetDir(VERCEL_SERVER_DATA);

  let staticCount = 0;
  let serverCount = 0;

  // 1. Copy pure static directories into .vercel_public
  for (const folder of ["assets", "screenshots"]) {
    for (const { full, rel } of walkFiles(path.join(PUBLIC_DIR, folder))) {
      copyFileEnsuringDir(full, path.join(VERCEL_PUBLIC, folder, rel));
      staticCount++;
    }
  }

  // 2. Copy mirror/ into .vercel_public/mirror (excluding _next/data),
  //    map mirror/anacional.net/_next/static -> _next/static,
  //    and record all mirrored keys for rewriteHtml().
  const mirrorDir = path.join(PUBLIC_DIR, "mirror");
  const mirroredKeys = [];

  for (const { full, rel } of walkFiles(mirrorDir)) {
    if (rel.startsWith("anacional.net/_next/data/")) {
      copyFileEnsuringDir(
        full,
        path.join(VERCEL_SERVER_DATA, "mirror", rel)
      );
      serverCount++;
      continue;
    }

    mirroredKeys.push(rel);
    copyFileEnsuringDir(
      full,
      path.join(VERCEL_PUBLIC, "mirror", rel),
      maybePatchJs
    );
    staticCount++;

    if (rel.startsWith("anacional.net/_next/static/")) {
      const nextStaticRel = rel.slice("anacional.net/_next/static/".length);
      copyFileEnsuringDir(
        full,
        path.join(VERCEL_PUBLIC, "_next", "static", nextStaticRel),
        maybePatchJs
      );
      staticCount++;
    }
  }

  // 3. Copy manifest.json to .vercel_public/manifest.json
  const mirrorManifest = path.join(mirrorDir, "anacional.net", "manifest.json");
  const rootManifest = path.join(PUBLIC_DIR, "manifest.json");
  const manifestSrc = fs.existsSync(mirrorManifest) ? mirrorManifest : rootManifest;
  if (fs.existsSync(manifestSrc)) {
    copyFileEnsuringDir(manifestSrc, path.join(VERCEL_PUBLIC, "manifest.json"));
    staticCount++;
  }

  // 4. Copy all captured HTML pages (outside mirror/) into .vercel_server_data/
  for (const { full, rel } of walkFiles(PUBLIC_DIR)) {
    if (rel.startsWith("mirror/") || rel.startsWith("assets/") || rel.startsWith("screenshots/")) {
      continue;
    }
    if (rel.endsWith(".html") && rel !== "snapshot.html") {
      copyFileEnsuringDir(full, path.join(VERCEL_SERVER_DATA, rel));
      serverCount++;
    }
  }

  // 5. Copy the admin panel and the chat page into the server data bundle
  const adminSrc = path.join(ROOT, "admin", "admin.html");
  if (fs.existsSync(adminSrc)) {
    copyFileEnsuringDir(adminSrc, path.join(VERCEL_SERVER_DATA, "_admin.html"));
    serverCount++;
  }
  const chatSrc = path.join(ROOT, "chat", "chat.html");
  if (fs.existsSync(chatSrc)) {
    copyFileEnsuringDir(chatSrc, path.join(VERCEL_SERVER_DATA, "_chat.html"));
    serverCount++;
  }
  const swSrc = path.join(PUBLIC_DIR, "sw.js");
  if (fs.existsSync(swSrc)) {
    copyFileEnsuringDir(swSrc, path.join(VERCEL_SERVER_DATA, "sw.js"));
    serverCount++;
  }
  const sportsSrc = path.join(ROOT, "sports", "sports.html");
  if (fs.existsSync(sportsSrc)) {
    copyFileEnsuringDir(sportsSrc, path.join(VERCEL_SERVER_DATA, "_sports.html"));
    serverCount++;
  }
  // catálogo local também disponível para as funções (o includeFiles só cobre .vercel_server_data)
  const seedSrc = path.join(ROOT, "lib", "catalog-seed.json");
  if (fs.existsSync(seedSrc)) {
    copyFileEnsuringDir(seedSrc, path.join(VERCEL_SERVER_DATA, "_catalog-seed.json"));
  }

  const instantSrc = path.join(ROOT, "instant", "instant.html");
  if (fs.existsSync(instantSrc)) {
    copyFileEnsuringDir(instantSrc, path.join(VERCEL_SERVER_DATA, "_instant.html"));
  }

  const splashSrc = path.join(ROOT, "splash", "splash-banca-diamante.html");
  if (fs.existsSync(splashSrc)) {
    copyFileEnsuringDir(splashSrc, path.join(VERCEL_SERVER_DATA, "_splash.html"));
    serverCount++;
  }

  // 6. Write mirror manifest for O(1) lookup in api/page.mjs
  fs.writeFileSync(
    path.join(VERCEL_SERVER_DATA, "_mirror_manifest.json"),
    JSON.stringify(mirroredKeys)
  );

  console.log(
    `[build-vercel] static files: ${staticCount} -> .vercel_public/ | server data files: ${serverCount} -> .vercel_server_data/ | devtool_disabled=${DISABLE_DEVTOOL}`
  );
}

main();
