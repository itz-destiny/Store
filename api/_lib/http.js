/* Small helpers shared by every API route. Routes use the Web-standard
   Request/Response signature that Vercel Functions run natively. */

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

/* wraps a handler so thrown HttpErrors become JSON replies and anything else is logged */
export function route(fn) {
  return async (req) => {
    try {
      return await fn(req);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra || {}) }, e.status);
      console.error(e);
      return json({ error: "Something went wrong on our side. Please try again." }, 500);
    }
  };
}

export async function readJSON(req, maxBytes = 200_000) {
  const type = req.headers.get("content-type") || "";
  if (!type.includes("application/json")) throw new HttpError(415, "Send the request as JSON.");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "That request is too big.");
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw new HttpError(400, "That request could not be read.");
  }
}

export function clientIP(req) {
  return (
    req.headers.get("x-real-ip") ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "local"
  );
}

/* the public address of the site, used for Paystack's return link */
export function siteOrigin(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, "");
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host") || url.host;
  const proto = req.headers.get("x-forwarded-proto") || url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export function isHttps(req) {
  return siteOrigin(req).startsWith("https://");
}
