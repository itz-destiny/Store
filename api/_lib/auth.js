/* Admin sign-in. The password lives in the ADMIN_PASSWORD environment variable;
   a signed, HTTP-only cookie keeps the admin signed in for 7 days. */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { HttpError, clientIP, isHttps } from "./http.js";
import { limit, clearLimit } from "./db.js";

const COOKIE = "savage_admin";
const DAYS = 7;

function key() {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) throw new HttpError(503, "Set ADMIN_PASSWORD in your Vercel project settings to turn on the admin board.");
  // changing the password signs every existing session out
  return process.env.SESSION_SECRET ? process.env.SESSION_SECRET + pw : "savage-session:" + pw;
}

const sign = (payload) => createHmac("sha256", key()).update(payload).digest("base64url");
const sha = (s) => createHash("sha256").update(String(s)).digest();

function readCookie(req, name) {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return "";
}

export function isAdmin(req) {
  const v = readCookie(req, COOKIE);
  const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = Buffer.from(sign(exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function requireAdmin(req) {
  key(); // reports a missing password clearly
  if (!isAdmin(req)) throw new HttpError(401, "Please sign in again.");
}

function cookie(req, value, maxAge) {
  return `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? "; Secure" : ""}`;
}

export async function login(req, password) {
  key();
  const ipKey = "login:" + clientIP(req);
  await limit(ipKey, 8, 15);
  const ok = timingSafeEqual(sha(password), sha(process.env.ADMIN_PASSWORD));
  if (!ok) throw new HttpError(401, "That password isn't right.");
  await clearLimit(ipKey);
  const exp = String(Date.now() + DAYS * 864e5);
  return cookie(req, `${exp}.${sign(exp)}`, DAYS * 86400);
}

export function logoutCookie(req) {
  return cookie(req, "", 0);
}
