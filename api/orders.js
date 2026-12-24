/* POST /api/orders            place an order ({via, customer, items}) or retry a payment ({retry: id})
   GET  /api/orders?id=SVG-1041 track an order (no personal details are returned)
   GET  /api/orders?task=cleanup the daily clean-up of unpaid orders (Vercel Cron) */
import { route, json, readJSON, clientIP, siteOrigin, HttpError } from "./_lib/http.js";
import { limit } from "./_lib/db.js";
import { createOrder, retryPayment, getOrder, publicOrder, cleanupStale } from "./_lib/shop.js";

export const POST = route(async (req) => {
  const body = await readJSON(req);
  await limit("order:" + clientIP(req), 20, 60);
  const origin = siteOrigin(req);
  if (body.retry) return json(await retryPayment(String(body.retry), origin));
  return json(await createOrder(body, origin), 201);
});

export const GET = route(async (req) => {
  const url = new URL(req.url);
  if (url.searchParams.get("task") === "cleanup") {
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) throw new HttpError(401, "Not allowed.");
    return json(await cleanupStale({ force: true }));
  }
  const id = String(url.searchParams.get("id") || "").trim().toUpperCase();
  if (!/^SVG-\d{1,9}$/.test(id)) throw new HttpError(400, "Order numbers look like SVG-1041.");
  await limit("track:" + clientIP(req), 60, 60);
  const o = await getOrder(id);
  if (!o) throw new HttpError(404, `We couldn't find ${id}. Check the number in your confirmation.`);
  return json({ order: publicOrder(o) });
});
