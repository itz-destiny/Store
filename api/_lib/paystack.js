/* Paystack: start a payment, check one, and check the signature on Paystack's webhook.
   Needs PAYSTACK_SECRET_KEY (sk_test_... or sk_live_...) in the Vercel project. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http.js";

const base = () => (process.env.PAYSTACK_API_BASE || "https://api.paystack.co").replace(/\/+$/, "");
export const paystackEnabled = () => !!process.env.PAYSTACK_SECRET_KEY;

async function call(path, init = {}) {
  let res;
  try {
    res = await fetch(base() + path, {
      ...init,
      headers: {
        authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        "content-type": "application/json",
        ...(init.headers || {}),
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    console.error("paystack unreachable", e);
    throw new HttpError(502, "We couldn't reach Paystack. Please try again in a moment.");
  }
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok && body.status === true, status: res.status, body };
}

export async function startPayment({ email, amountNaira, reference, callbackUrl, orderId }) {
  const r = await call("/transaction/initialize", {
    method: "POST",
    body: JSON.stringify({
      email,
      amount: amountNaira * 100,
      currency: "NGN",
      reference,
      callback_url: callbackUrl,
      metadata: { order_id: orderId, cancel_action: callbackUrl + "&cancelled=1" },
    }),
  });
  if (!r.ok) {
    console.error("paystack initialize failed", r.status, r.body?.message);
    throw new HttpError(502, "Paystack couldn't start the payment. Please try again.");
  }
  return r.body.data.authorization_url;
}

/* returns {paid, amountKobo} for a reference, asking Paystack directly */
export async function checkPayment(reference) {
  const r = await call("/transaction/verify/" + encodeURIComponent(reference));
  if (!r.ok) return { paid: false, amountKobo: 0, known: r.status !== 404 && r.status !== 400 };
  const d = r.body.data || {};
  return { paid: d.status === "success", amountKobo: d.amount, currency: d.currency, known: true, state: d.status };
}

export function validSignature(rawBody, signature) {
  if (!process.env.PAYSTACK_SECRET_KEY || !signature) return false;
  const want = Buffer.from(createHmac("sha512", process.env.PAYSTACK_SECRET_KEY).update(rawBody).digest("hex"));
  const got = Buffer.from(String(signature));
  return want.length === got.length && timingSafeEqual(want, got);
}
