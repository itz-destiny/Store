/* Local preview that behaves like Vercel: static files from the project folder, and
   api/*.js run as functions. Reads settings from .env.local if it exists.
   Run: npm run dev  (then open http://localhost:3000) */
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(import.meta.url), "../..");
const PORT = Number(process.env.PORT || 3000);

const envFile = join(ROOT, ".env.local");
if (existsSync(envFile))
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".png": "image/png", ".svg": "image/svg+xml", ".txt": "text/plain", ".ico": "image/x-icon", ".webp": "image/webp" };
const PRIVATE = /^\/(node_modules|scripts|test|api\/_lib|\.)/;

async function api(req, res, name) {
  const file = join(ROOT, "api", name + ".js");
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(file)) return send(res, 404, "Not found");
  const mod = await import(pathToFileURL(file).href);
  const fn = mod[req.method];
  if (!fn) return send(res, 405, "Method not allowed");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  const request = new Request(`http://${req.headers.host}${req.url}`, {
    method: req.method,
    headers,
    body: ["GET", "HEAD"].includes(req.method) ? undefined : body,
  });
  const out = await fn(request);
  const h = {};
  out.headers.forEach((v, k) => (h[k] = v));
  const setCookie = out.headers.getSetCookie?.();
  if (setCookie?.length) h["set-cookie"] = setCookie;
  res.writeHead(out.status, h);
  res.end(Buffer.from(await out.arrayBuffer()));
}

function send(res, code, text) {
  res.writeHead(code, { "content-type": "text/plain" });
  res.end(text);
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://x");
    let path = decodeURIComponent(url.pathname);
    const m = path.match(/^\/api\/([^/]+?)\/?$/);
    if (m) return await api(req, res, m[1]);
    if (PRIVATE.test(path)) return send(res, 404, "Not found");
    if (path.endsWith("/")) path += "index.html";
    let file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) return send(res, 403, "Forbidden");
    if (!extname(file) && existsSync(file + ".html")) file += ".html"; // cleanUrls
    const s = await stat(file).catch(() => null);
    if (!s?.isFile()) return send(res, 404, "Not found");
    res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(await readFile(file));
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, "Server error");
  }
}).listen(PORT, () => console.log(`Savage running at http://localhost:${PORT}`));
