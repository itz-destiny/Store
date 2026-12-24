/* /api/admin?action=...  everything the admin board does. All actions except
   login need the signed-in cookie. */
import { put, del } from "@vercel/blob";
import { route, json, readJSON, HttpError } from "./_lib/http.js";
import { login, logoutCookie, requireAdmin, isAdmin } from "./_lib/auth.js";
import { query, saveSettings, getSettings, transaction } from "./_lib/db.js";
import { cleanSettings, slug, GARMENT_IDS } from "./_lib/settings.js";
import { loadCatalog, listOrders, updateOrder, cleanupStale } from "./_lib/shop.js";
import { paystackEnabled } from "./_lib/paystack.js";

const action = (req) => new URL(req.url).searchParams.get("action") || "";

function setup() {
  return {
    database: !!(process.env.DATABASE_URL || process.env.POSTGRES_URL),
    blob: !!process.env.BLOB_READ_WRITE_TOKEN,
    paystack: paystackEnabled(),
    paystackMode: (process.env.PAYSTACK_SECRET_KEY || "").startsWith("sk_live_") ? "live" : "test",
    email: !!(process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL),
    receipts: !!(process.env.RESEND_API_KEY && process.env.RESEND_FROM),
  };
}

export const GET = route(async (req) => {
  const a = action(req);
  if (a === "me") {
    if (!process.env.ADMIN_PASSWORD) return json({ signedIn: false, needsPassword: true });
    return json({ signedIn: isAdmin(req) });
  }
  requireAdmin(req);
  if (a === "data") {
    await cleanupStale().catch((e) => console.error("cleanup", e));
    const [catalog, orders] = await Promise.all([loadCatalog({ admin: true }), listOrders()]);
    return json({ catalog, orders, setup: setup() });
  }
  if (a === "orders") return json({ orders: await listOrders() });
  throw new HttpError(404, "Unknown action.");
});

export const POST = route(async (req) => {
  const a = action(req);
  if (a === "login") {
    const { password } = await readJSON(req);
    const cookie = await login(req, String(password || ""));
    return json({ signedIn: true }, 200, { "set-cookie": cookie });
  }
  if (a === "logout") return json({ signedIn: false }, 200, { "set-cookie": logoutCookie(req) });

  requireAdmin(req);

  if (a === "upload") return upload(req);

  const body = await readJSON(req, 2_500_000);

  if (a === "order") {
    const o = await updateOrder(String(body.id), { status: body.status, payment: body.payment, note: body.note });
    return json({ order: o });
  }

  if (a === "settings") {
    const clean = cleanSettings(body.settings);
    await saveSettings(clean);
    return json({ settings: await getSettings() });
  }

  if (a === "stock") {
    // rows: [{garment, colour, size, qty}] where qty null means "not tracked, unlimited"
    const s = await getSettings();
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 2000) : [];
    await transaction(async (c) => {
      for (const r of rows) {
        if (!GARMENT_IDS.includes(r.garment)) continue;
        if (!s.colours.some((x) => x.id === r.colour) || !s.sizes.some((x) => x.id === r.size)) continue;
        const qty = r.qty === null || r.qty === "" ? null : Number(r.qty);
        if (qty !== null && (!Number.isInteger(qty) || qty < -100000 || qty > 1_000_000)) throw new HttpError(400, "Stock counts must be whole numbers.");
        await c.query(
          "insert into stock (garment, colour, size, qty) values ($1,$2,$3,$4) on conflict (garment, colour, size) do update set qty = $4",
          [r.garment, r.colour, r.size, qty]
        );
      }
    });
    return json({ catalog: await loadCatalog({ admin: true }) });
  }

  if (a === "design") {
    const name = String(body.name || "").trim().slice(0, 40);
    const note = String(body.note || "").trim().slice(0, 120);
    if (name.length < 2) throw new HttpError(400, "Give the design a name.");
    if (body.id) {
      const { rows } = await query("select * from designs where id = $1", [body.id]);
      if (!rows[0]) throw new HttpError(404, "No such design.");
      const image = body.image === undefined ? rows[0].image_url : body.image;
      if (rows[0].kind === "image" && !image) throw new HttpError(400, "Add the artwork file.");
      await query("update designs set name = $2, note = $3, live = $4, trending = $5, image_url = $6 where id = $1", [
        body.id, name, note, !!body.live, !!body.trending, image,
      ]);
      if (rows[0].image_url && rows[0].image_url !== image) removeBlob(rows[0].image_url);
    } else {
      if (!body.image) throw new HttpError(400, "Add the artwork file.");
      const base = slug(name) || "design";
      let id = base;
      for (let n = 2; (await query("select 1 from designs where id = $1", [id])).rows.length; n++) id = `${base}-${n}`;
      const { rows: m } = await query("select coalesce(min(sort), 0) - 1 s from designs");
      await query(
        "insert into designs (id, name, note, kind, image_url, live, trending, sort) values ($1,$2,$3,'image',$4,$5,$6,$7)",
        [id, name, note, body.image, body.live !== false, !!body.trending, m[0].s]
      );
    }
    return json({ catalog: await loadCatalog({ admin: true }) });
  }

  if (a === "design-delete") {
    const { rows } = await query("delete from designs where id = $1 returning image_url", [String(body.id)]);
    if (rows[0]?.image_url) removeBlob(rows[0].image_url);
    return json({ catalog: await loadCatalog({ admin: true }) });
  }

  if (a === "design-sort") {
    const ids = Array.isArray(body.ids) ? body.ids.map(String).slice(0, 500) : [];
    await transaction(async (c) => {
      for (let i = 0; i < ids.length; i++) await c.query("update designs set sort = $2 where id = $1", [ids[i], i]);
    });
    return json({ catalog: await loadCatalog({ admin: true }) });
  }

  throw new HttpError(404, "Unknown action.");
});

const TYPES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };

/* artwork upload: the file is the request body. Stored in Vercel Blob when it's
   connected; without Blob (local testing) small files are kept in the database. */
async function upload(req) {
  const type = (req.headers.get("content-type") || "").split(";")[0].trim();
  if (!TYPES[type]) throw new HttpError(415, "Upload a PNG, JPG, WebP or SVG file.");
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) throw new HttpError(400, "That file is empty.");
  if (buf.length > 4_400_000) throw new HttpError(413, "That file is over 4 MB. Please export a smaller one.");
  if (type === "image/svg+xml" && /<script|on\w+\s*=|javascript:/i.test(buf.toString("utf8"))) throw new HttpError(400, "That SVG contains scripts. Please export it again without them.");
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const name = slug(new URL(req.url).searchParams.get("name") || "design") || "design";
    const blob = await put(`designs/${name}.${TYPES[type]}`, buf, { access: "public", contentType: type, addRandomSuffix: true });
    return json({ url: blob.url });
  }
  if (buf.length > 1_500_000) throw new HttpError(413, "Connect Vercel Blob storage to upload files over 1.5 MB.");
  return json({ url: `data:${type};base64,${buf.toString("base64")}` });
}

function removeBlob(url) {
  if (process.env.BLOB_READ_WRITE_TOKEN && /^https:\/\/[^/]+\.blob\.vercel-storage\.com\//.test(url))
    del(url).catch((e) => console.error("blob delete", e.message));
}
