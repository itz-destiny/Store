/* Optional email alerts through Resend (resend.com).
   RESEND_API_KEY + NOTIFY_EMAIL: you get an email for every new order.
   RESEND_FROM (an address on a domain you verified in Resend): customers who gave an
   email also get a receipt. Without these, nothing is sent and orders still work. */

const naira = (n) => "₦" + Number(n).toLocaleString("en-NG");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

async function send({ to, subject, html }) {
  const key = process.env.RESEND_API_KEY;
  if (!key || !to) return;
  try {
    const res = await fetch((process.env.RESEND_API_BASE || "https://api.resend.com") + "/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from: process.env.RESEND_FROM || "Savage Orders <onboarding@resend.dev>", to, subject, html }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.error("email not sent", res.status, await res.text().catch(() => ""));
  } catch (e) {
    console.error("email not sent", e.message);
  }
}

const lines = (o) =>
  o.items
    .map((i) => `<li>${i.qty}× ${esc(i.design_name)} ${esc(i.garment_label)} · ${esc(i.colour_name)} · ${esc(i.size)} — ${naira(i.price * i.qty)}</li>`)
    .join("");

export async function orderAlert(o, why) {
  const c = o.customer;
  await send({
    to: process.env.NOTIFY_EMAIL,
    subject: `${why === "paid" ? "Paid" : "New WhatsApp"} order ${o.id} · ${naira(o.total)}`,
    html: `<h2>${esc(o.id)}: ${why === "paid" ? "paid with Paystack" : "placed on WhatsApp, awaiting payment"}</h2>
      <ul>${lines(o)}</ul>
      <p>Delivery ${naira(o.delivery)} · <b>Total ${naira(o.total)}</b></p>
      <p>${esc(c.name)}<br>${esc(c.phone)}${c.email ? "<br>" + esc(c.email) : ""}<br>${esc(c.address)}, ${esc(c.state)}</p>`,
  });
}

export async function receipt(o) {
  if (!process.env.RESEND_FROM || !o.customer.email) return;
  await send({
    to: o.customer.email,
    subject: `Your Savage order ${o.id}`,
    html: `<h2>Thanks, ${esc(o.customer.name.split(" ")[0])}. We've got your payment.</h2>
      <p>Your order <b>${esc(o.id)}</b> is in the print queue.</p>
      <ul>${lines(o)}</ul>
      <p>Delivery ${naira(o.delivery)} · <b>Total ${naira(o.total)}</b></p>
      <p>Delivering to ${esc(o.customer.address)}, ${esc(o.customer.state)}.</p>`,
  });
}
