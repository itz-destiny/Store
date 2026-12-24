/* GET  /api/paystack?reference=...  the shop asks this when Paystack sends the customer back
   POST /api/paystack                Paystack's webhook (set it in Paystack → Settings → API Keys & Webhooks) */
import { route, json, HttpError } from "./_lib/http.js";
import { validSignature } from "./_lib/paystack.js";
import { confirmPayment, publicOrder } from "./_lib/shop.js";

export const GET = route(async (req) => {
  const ref = new URL(req.url).searchParams.get("reference");
  if (!ref) throw new HttpError(400, "Missing payment reference.");
  const r = await confirmPayment(ref);
  return json({ order: publicOrder(r.order), paid: r.order.payment === "paid", mismatch: !!r.mismatch, state: r.state || null });
});

export const POST = route(async (req) => {
  const raw = await req.text();
  if (!validSignature(raw, req.headers.get("x-paystack-signature"))) throw new HttpError(401, "Bad signature.");
  let event;
  try { event = JSON.parse(raw); } catch { throw new HttpError(400, "Bad body."); }
  if (event.event === "charge.success" && event.data?.reference) {
    try {
      await confirmPayment(event.data.reference);
    } catch (e) {
      // a reference that isn't ours (another app on the same Paystack account) is not an error
      if (!(e instanceof HttpError) || e.status >= 500) throw e;
    }
  }
  return json({ ok: true });
});
