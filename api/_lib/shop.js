/* The shop's rules: what is on sale, how orders are priced and checked, how stock is
   held and given back, and how a payment is confirmed. Prices always come from here,
   never from the browser. */
import { randomBytes } from "node:crypto";
import { HttpError } from "./http.js";
import { query, transaction, getSettings } from "./db.js";
import { paystackEnabled, startPayment, checkPayment } from "./paystack.js";
import { orderAlert, receipt } from "./notify.js";

export const STATUSES = ["new", "printing", "ready", "delivered", "cancelled"];
const comboKey = (g, c, s) => `${g}|${c}|${s}`;

/* ---------- catalog ---------- */

export async function loadCatalog({ admin = false } = {}) {
  const [settings, designs, stock] = await Promise.all([
    getSettings(),
    query("select id, name, note, kind, image_url, live, trending, sort from designs order by sort, created_at"),
    query("select garment, colour, size, qty from stock"),
  ]);
  const stockMap = {};
  for (const r of stock.rows) if (admin || r.qty !== null) stockMap[comboKey(r.garment, r.colour, r.size)] = r.qty;
  const list = designs.rows
    .filter((d) => admin || d.live)
    .map((d) => ({
      id: d.id,
      name: d.name,
      note: d.note,
      kind: d.kind,
      image: d.image_url || "",
      trending: d.trending,
      ...(admin ? { live: d.live, sort: d.sort } : {}),
    }));
  const out = {
    open: settings.open,
    closedNote: settings.closedNote,
    whatsapp: settings.whatsapp,
    garments: settings.garments,
    colours: settings.colours,
    sizes: settings.sizes,
    delivery: settings.delivery,
    maxQty: settings.maxQty,
    drops: settings.drops,
    policies: settings.policies,
    designs: list,
    stock: stockMap,
    payments: { paystack: paystackEnabled(), whatsapp: !!settings.whatsapp },
  };
  if (admin) out.settings = settings;
  return out;
}

/* ---------- stock ---------- */

function needs(items) {
  const m = new Map();
  for (const i of items) {
    const k = comboKey(i.garment, i.colour, i.size);
    m.set(k, { g: i.garment, c: i.colour, s: i.size, n: (m.get(k)?.n || 0) + i.qty, label: `${i.design_name} ${i.garment_label}, ${i.colour_name}, ${i.size}` });
  }
  return [...m.values()];
}

/* takes the items out of stock. Untracked combos (no stock row, or a blank count) are
   unlimited. With force, counts may go below zero (a payment that arrived late). */
async function holdStock(c, items, force = false) {
  const list = needs(items);
  const { rows } = await c.query(
    `select s.garment, s.colour, s.size, s.qty from stock s
     join unnest($1::text[], $2::text[], $3::text[]) as u(g, c, z) on s.garment = u.g and s.colour = u.c and s.size = u.z
     where s.qty is not null for update of s`,
    [list.map((x) => x.g), list.map((x) => x.c), list.map((x) => x.s)]
  );
  const have = new Map(rows.map((r) => [comboKey(r.garment, r.colour, r.size), r.qty]));
  for (const x of list) {
    const k = comboKey(x.g, x.c, x.s);
    if (!have.has(k)) continue;
    const left = have.get(k);
    if (!force && left < x.n)
      throw new HttpError(409, left > 0 ? `Only ${left} left of ${x.label}.` : `${x.label} just sold out.`, { soldOut: { key: k, left: Math.max(0, left) } });
  }
  for (const x of list)
    if (have.has(comboKey(x.g, x.c, x.s)))
      await c.query("update stock set qty = qty - $4 where garment = $1 and colour = $2 and size = $3", [x.g, x.c, x.s, x.n]);
}

async function releaseStock(c, items) {
  for (const x of needs(items))
    await c.query("update stock set qty = qty + $4 where garment = $1 and colour = $2 and size = $3 and qty is not null", [x.g, x.c, x.s, x.n]);
}

/* ---------- orders ---------- */

const rowToOrder = (r) => ({
  id: r.id,
  createdAt: new Date(r.created_at).getTime(),
  customer: r.customer,
  items: r.items,
  subtotal: r.subtotal,
  delivery: r.delivery,
  total: r.total,
  via: r.via,
  payment: r.payment,
  status: r.status,
  paystackRef: r.paystack_ref,
  paidAt: r.paid_at ? new Date(r.paid_at).getTime() : null,
  note: r.note,
});

/* what anyone with the order number may see: no name, phone or address */
export const publicOrder = (o) => ({
  id: o.id,
  createdAt: o.createdAt,
  items: o.items.map(({ design, design_name, garment, garment_label, colour, colour_name, size, qty, price }) => ({
    design, design_name, garment, garment_label, colour, colour_name, size, qty, price,
  })),
  subtotal: o.subtotal,
  delivery: o.delivery,
  total: o.total,
  via: o.via,
  payment: o.payment,
  status: o.status,
});

export async function getOrder(id, c) {
  const { rows } = await (c || { query }).query("select * from orders where id = $1", [id]);
  return rows[0] ? rowToOrder(rows[0]) : null;
}

const text = (v, min, max, name) => {
  const t = String(v ?? "").trim().replace(/\s+/g, " ");
  if (t.length < min) throw new HttpError(400, `Please fill in your ${name}.`, { field: name });
  return t.slice(0, max);
};

function checkCustomer(raw, via, settings) {
  const c = raw || {};
  const name = text(c.name, 2, 80, "name");
  const phone = text(c.phone, 1, 24, "phone");
  if (phone.replace(/\D/g, "").length < 10) throw new HttpError(400, "Please check your WhatsApp number.", { field: "phone" });
  const email = String(c.email || "").trim().slice(0, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, "Please check your email address.", { field: "email" });
  if (via === "paystack" && !email) throw new HttpError(400, "Paystack needs an email address for your receipt.", { field: "email" });
  const area = settings.delivery.find((d) => d.state === c.state);
  if (!area) throw new HttpError(400, "Please choose where we're delivering to.", { field: "state" });
  const address = text(c.address, 6, 300, "address");
  return { customer: { name, phone, email, state: area.state, address }, fee: area.fee };
}

async function checkItems(raw, settings) {
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(400, "Your bag is empty.");
  if (raw.length > 30) throw new HttpError(400, "That's a lot of items. Please split it into two orders.");
  const { rows: designs } = await query("select id, name from designs where live");
  const byId = new Map(designs.map((d) => [d.id, d]));
  const merged = new Map();
  for (const i of raw) {
    const d = byId.get(String(i.design));
    const g = settings.garments[i.garment];
    const col = settings.colours.find((c) => c.id === i.colour && c.live);
    const size = settings.sizes.find((s) => s.id === i.size && s.live);
    if (!d) throw new HttpError(409, "One of the designs in your bag is no longer available. Please remove it and try again.", { refresh: true });
    if (!g || !g.live || !col || !size) throw new HttpError(409, `${d.name} isn't available in that garment, colour or size any more.`, { refresh: true });
    const qty = Number(i.qty);
    if (!Number.isInteger(qty) || qty < 1) throw new HttpError(400, "Please check the quantities in your bag.");
    const k = [d.id, i.garment, col.id, size.id].join("|");
    const prev = merged.get(k);
    merged.set(k, {
      design: d.id,
      design_name: d.name,
      garment: i.garment,
      garment_label: g.label,
      colour: col.id,
      colour_name: col.name,
      size: size.id,
      qty: (prev?.qty || 0) + qty,
      price: g.price,
    });
  }
  const items = [...merged.values()];
  for (const i of items)
    if (i.qty > settings.maxQty) throw new HttpError(400, `You can order up to ${settings.maxQty} of one item.`);
  return items;
}

const newRef = (id) => `${id}-${randomBytes(4).toString("hex")}`;

function whatsappLink(settings, o) {
  if (!settings.whatsapp) return "";
  const c = o.customer;
  const lines = o.items.map((i) => `• ${i.qty}× ${i.design_name} ${i.garment_label} (${i.colour_name} · Size ${i.size})`).join("\n");
  const msg = `Hi Savage! New order ${o.id}\n${lines}\nDelivery: ₦${o.delivery.toLocaleString("en-NG")}\nTotal: ₦${o.total.toLocaleString("en-NG")}\n\n${c.name}\n${c.phone}\n${c.address}, ${c.state}`;
  return `https://wa.me/${settings.whatsapp}?text=${encodeURIComponent(msg)}`;
}

export async function createOrder(input, origin) {
  cleanupStale().catch((e) => console.error("cleanup", e));
  const settings = await getSettings();
  if (!settings.open) throw new HttpError(403, settings.closedNote || "The shop is closed right now.");
  const via = input.via;
  if (via === "paystack" && !paystackEnabled()) throw new HttpError(400, "Card payments aren't switched on yet. Please order on WhatsApp.");
  if (via === "whatsapp" && !settings.whatsapp) throw new HttpError(400, "WhatsApp orders aren't switched on yet.");
  if (via !== "paystack" && via !== "whatsapp") throw new HttpError(400, "Please choose how to pay.");

  const { customer, fee } = checkCustomer(input.customer, via, settings);
  const items = await checkItems(input.items, settings);
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const total = subtotal + fee;

  const order = await transaction(async (c) => {
    const { rows } = await c.query("select 'SVG-' || nextval('order_seq') id");
    const id = rows[0].id;
    await holdStock(c, items);
    const ref = via === "paystack" ? newRef(id) : null;
    const ins = await c.query(
      `insert into orders (id, customer, items, subtotal, delivery, total, via, payment, status, paystack_ref, stock_held)
       values ($1, $2, $3, $4, $5, $6, $7, 'pending', 'new', $8, true) returning *`,
      [id, customer, JSON.stringify(items), subtotal, fee, total, via, ref]
    );
    return rowToOrder(ins.rows[0]);
  });

  if (via === "paystack") {
    try {
      const payUrl = await startPayment({
        email: customer.email,
        amountNaira: total,
        reference: order.paystackRef,
        callbackUrl: `${origin}/?order=${encodeURIComponent(order.id)}`,
        orderId: order.id,
      });
      return { order: publicOrder(order), payUrl };
    } catch (e) {
      await cancelOrder(order.id, "Paystack could not start the payment").catch(() => {});
      throw e;
    }
  }
  await orderAlert(order, "whatsapp");
  return { order: publicOrder(order), whatsappUrl: whatsappLink(settings, order) };
}

/* a customer who left the Paystack page can try again with the same order */
export async function retryPayment(id, origin) {
  if (!paystackEnabled()) throw new HttpError(400, "Card payments aren't switched on.");
  const o = await getOrder(id);
  if (!o || o.via !== "paystack") throw new HttpError(404, "We couldn't find that order.");
  if (o.payment === "paid") return { order: publicOrder(o) };
  const ref = newRef(o.id);
  await transaction(async (c) => {
    const { rows } = await c.query("select * from orders where id = $1 for update", [id]);
    const cur = rowToOrder(rows[0]);
    if (cur.status === "cancelled") await holdStock(c, cur.items);
    await c.query("update orders set paystack_ref = $2, status = 'new', stock_held = true, updated_at = now() where id = $1", [id, ref]);
  });
  const payUrl = await startPayment({
    email: o.customer.email,
    amountNaira: o.total,
    reference: ref,
    callbackUrl: `${origin}/?order=${encodeURIComponent(o.id)}`,
    orderId: o.id,
  });
  return { order: publicOrder({ ...o, status: "new" }), payUrl };
}

/* marks an order paid once Paystack confirms the money; safe to call many times */
export async function confirmPayment(reference) {
  const m = String(reference || "").match(/^(SVG-\d+)-[0-9a-f]{8}$/);
  if (!m) throw new HttpError(400, "That payment reference isn't one of ours.");
  const check = await checkPayment(reference);
  const result = await transaction(async (c) => {
    const { rows } = await c.query("select * from orders where id = $1 for update", [m[1]]);
    if (!rows[0]) throw new HttpError(404, "We couldn't find that order.");
    const o = rowToOrder(rows[0]);
    if (o.payment === "paid") return { order: o, changed: false };
    if (!check.paid) return { order: o, changed: false, state: check.state };
    if (check.amountKobo !== o.total * 100 || (check.currency && check.currency !== "NGN")) {
      await c.query("update orders set note = trim(note || ' Paystack amount did not match the order total; check it in Paystack.'), updated_at = now() where id = $1", [o.id]);
      console.error("amount mismatch", o.id, check.amountKobo, o.total);
      return { order: o, changed: false, mismatch: true };
    }
    // the order timed out before the money arrived: bring it back
    if (o.status === "cancelled") await holdStock(c, o.items, true);
    const up = await c.query(
      `update orders set payment = 'paid', paid_at = now(), paystack_ref = $2, stock_held = true,
       status = case when status = 'cancelled' then 'new' else status end, updated_at = now() where id = $1 returning *`,
      [o.id, reference]
    );
    return { order: rowToOrder(up.rows[0]), changed: true };
  });
  if (result.changed) await Promise.all([orderAlert(result.order, "paid"), receipt(result.order)]);
  return result;
}

export async function cancelOrder(id, why) {
  return transaction(async (c) => {
    const { rows } = await c.query("select * from orders where id = $1 for update", [id]);
    if (!rows[0]) throw new HttpError(404, "No such order.");
    const o = rowToOrder(rows[0]);
    if (o.status === "cancelled") return o;
    if (rows[0].stock_held) await releaseStock(c, o.items);
    const up = await c.query(
      "update orders set status = 'cancelled', stock_held = false, note = trim(note || ' ' || $2), updated_at = now() where id = $1 returning *",
      [id, why ? `Cancelled: ${why}.` : ""]
    );
    return rowToOrder(up.rows[0]);
  });
}

/* admin changes to an order */
export async function updateOrder(id, change) {
  const o = await getOrder(id);
  if (!o) throw new HttpError(404, "No such order.");
  if (change.status !== undefined && !STATUSES.includes(change.status)) throw new HttpError(400, "Unknown status.");
  if (change.status === "cancelled" && o.status !== "cancelled") await cancelOrder(id, "by the shop");
  else if (change.status && change.status !== o.status) {
    await transaction(async (c) => {
      const { rows } = await c.query("select * from orders where id = $1 for update", [id]);
      if (rows[0].status === "cancelled" && !rows[0].stock_held) await holdStock(c, rowToOrder(rows[0]).items);
      await c.query("update orders set status = $2, stock_held = true, updated_at = now() where id = $1", [id, change.status]);
    });
  }
  if (change.payment === "paid" && o.payment !== "paid") {
    const { rows } = await query("update orders set payment = 'paid', paid_at = now(), updated_at = now() where id = $1 returning *", [id]);
    await receipt(rowToOrder(rows[0]));
  } else if (change.payment === "pending" && o.payment === "paid") {
    await query("update orders set payment = 'pending', paid_at = null, updated_at = now() where id = $1", [id]);
  }
  if (typeof change.note === "string") await query("update orders set note = $2, updated_at = now() where id = $1", [id, change.note.slice(0, 1000)]);
  return getOrder(id);
}

export async function listOrders() {
  const { rows } = await query("select * from orders order by created_at desc limit 2000");
  return rows.map(rowToOrder);
}

/* unpaid orders past their hold time give their stock back. Paystack orders are checked
   with Paystack first, in case the money came through but the customer never returned. */
let lastCleanup = 0;
export async function cleanupStale({ force = false } = {}) {
  if (!force && Date.now() - lastCleanup < 60_000) return { checked: 0 };
  lastCleanup = Date.now();
  const s = await getSettings();
  const { rows } = await query(
    `select * from orders where payment = 'pending' and status = 'new' and (
       (via = 'paystack' and greatest(created_at, updated_at) < now() - make_interval(hours => $1)) or
       (via = 'whatsapp' and greatest(created_at, updated_at) < now() - make_interval(hours => $2))
     ) order by created_at limit 25`,
    [s.holdHours.paystack, s.holdHours.whatsapp]
  );
  let cancelled = 0, paid = 0;
  for (const r of rows) {
    const o = rowToOrder(r);
    if (o.via === "paystack" && o.paystackRef && paystackEnabled()) {
      try {
        const res = await confirmPayment(o.paystackRef);
        if (res.changed) { paid++; continue; }
      } catch (e) {
        console.error("cleanup check", o.id, e.message);
        continue; // Paystack unreachable: try again next time rather than cancel a paid order
      }
    }
    await cancelOrder(o.id, o.via === "paystack" ? "payment not completed in time" : "not paid in time");
    cancelled++;
  }
  return { checked: rows.length, cancelled, paid };
}
