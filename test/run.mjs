/* End-to-end checks of the API against a real Postgres and a fake Paystack.
   Needs TEST_DATABASE_URL pointing at a Postgres server you can create databases on, e.g.
   TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm test */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import pg from "pg";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
if (!ADMIN_URL) { console.error("Set TEST_DATABASE_URL (see the top of this file)."); process.exit(1); }
const DB = "savage_test_" + process.pid;
const SECRET = "sk_test_fake_secret";
const PORT = 3999, PS_PORT = 4010;

/* ---- fake Paystack + Resend ---- */
const tx = new Map(); const emails = [];
const fake = createServer(async (req, res) => {
  let body = ""; for await (const c of req) body += c;
  const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
  if (req.url === "/emails") { emails.push(JSON.parse(body)); return send(200, { id: "e" }); }
  if (req.headers.authorization !== `Bearer ${SECRET}`) return send(401, { status: false, message: "bad key" });
  if (req.url === "/transaction/initialize") {
    const b = JSON.parse(body);
    tx.set(b.reference, { amount: b.amount, status: "abandoned", email: b.email, callback: b.callback_url });
    return send(200, { status: true, data: { authorization_url: `http://pay.test/${b.reference}`, reference: b.reference } });
  }
  const m = req.url.match(/^\/transaction\/verify\/(.+)$/);
  if (m) {
    const t = tx.get(decodeURIComponent(m[1]));
    if (!t) return send(400, { status: false, message: "Transaction reference not found" });
    return send(200, { status: true, data: { status: t.status, amount: t.paidAmount ?? t.amount, currency: "NGN" } });
  }
  send(404, { status: false });
}).listen(PS_PORT);

/* ---- database + app ---- */
const admin = new pg.Client({ connectionString: ADMIN_URL });
await admin.connect();
await admin.query(`drop database if exists ${DB}`);
await admin.query(`create database ${DB}`);
const dbUrl = ADMIN_URL.replace(/\/[^/?]*(\?|$)/, `/${DB}$1`);
const app = spawn(process.execPath, ["scripts/dev.mjs"], {
  env: {
    ...process.env, PORT: String(PORT), DATABASE_URL: dbUrl, ADMIN_PASSWORD: "correct horse",
    PAYSTACK_SECRET_KEY: SECRET, PAYSTACK_API_BASE: `http://127.0.0.1:${PS_PORT}`,
    RESEND_API_KEY: "re_fake", RESEND_API_BASE: `http://127.0.0.1:${PS_PORT}`, NOTIFY_EMAIL: "owner@example.com", RESEND_FROM: "Shop <shop@example.com>",
    BLOB_READ_WRITE_TOKEN: "", CRON_SECRET: "cron-secret",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let appLog = ""; app.stdout.on("data", d => appLog += d); app.stderr.on("data", d => appLog += d);
await new Promise((ok, bad) => { const t = setTimeout(() => bad(new Error("app did not start")), 8000); app.stdout.on("data", d => { if (String(d).includes("running")) { clearTimeout(t); ok(); } }); });

const base = `http://127.0.0.1:${PORT}`;
let cookie = "";
async function call(method, path, body, headers = {}) {
  const r = await fetch(base + path, {
    method, headers: { ...(body !== undefined && !(body instanceof Uint8Array) ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  const sc = r.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
  return { status: r.status, body: await r.json().catch(() => null) };
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log("  ✓ " + name); }
  catch (e) { failed++; console.log("  ✗ " + name + "\n      " + e.message); }
}
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg || "expected"}: ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const ok = (v, msg) => { if (!v) throw new Error(msg || "expected true"); };
const customer = { name: "Ada Obi", phone: "0803 123 4567", email: "ada@example.com", state: "Lagos", address: "12 Allen Avenue, Ikeja" };
const item = (o = {}) => ({ design: "spinazola", garment: "shirt", colour: "black", size: "M", qty: 1, ...o });

console.log("Savage API tests");

await test("catalog lists the built-in designs and default prices", async () => {
  const r = await call("GET", "/api/catalog");
  eq(r.status, 200);
  eq(r.body.designs.map(d => d.id), ["spinazola", "spin-names", "pedri", "stoppage", "cooked"]);
  eq(r.body.garments.shirt.price, 18000);
  eq(r.body.payments, { paystack: true, whatsapp: false });
  ok(r.body.policies.includes("## Delivery"));
});

await test("admin data is locked without signing in", async () => {
  eq((await call("GET", "/api/admin?action=data")).status, 401);
  eq((await call("GET", "/api/admin?action=me")).body, { signedIn: false });
});

await test("wrong password is refused, right one signs in", async () => {
  eq((await call("POST", "/api/admin?action=login", { password: "nope" })).status, 401);
  const r = await call("POST", "/api/admin?action=login", { password: "correct horse" });
  eq(r.status, 200); ok(cookie.startsWith("savage_admin="));
  eq((await call("GET", "/api/admin?action=me")).body, { signedIn: true });
});

await test("a forged session cookie is refused", async () => {
  const real = cookie;
  cookie = "savage_admin=99999999999999.forged";
  eq((await call("GET", "/api/admin?action=data")).status, 401);
  cookie = real;
});

let settings;
await test("settings save and bad settings are refused", async () => {
  const d = await call("GET", "/api/admin?action=data");
  settings = d.body.catalog.settings;
  const bad = await call("POST", "/api/admin?action=settings", { settings: { ...settings, garments: { ...settings.garments, shirt: { ...settings.garments.shirt, price: -5 } } } });
  eq(bad.status, 400);
  const r = await call("POST", "/api/admin?action=settings", { settings: { ...settings, whatsapp: "0809 999 0000" } });
  eq(r.status, 200); eq(r.body.settings.whatsapp, "2348099990000");
  eq((await call("GET", "/api/catalog")).body.payments.whatsapp, true);
});

await test("stock can be set, and blank means unlimited", async () => {
  const r = await call("POST", "/api/admin?action=stock", { rows: [{ garment: "shirt", colour: "black", size: "M", qty: 2 }, { garment: "shirt", colour: "white", size: "L", qty: null }] });
  eq(r.status, 200);
  const c = (await call("GET", "/api/catalog")).body;
  eq(c.stock["shirt|black|M"], 2); eq(c.stock["shirt|white|L"], undefined);
});

let order1;
await test("Paystack order: server sets the price, holds stock, starts payment", async () => {
  const r = await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ qty: 2, price: 1 })] });
  eq(r.status, 201, "status");
  order1 = r.body.order;
  eq(order1.total, 2 * 18000 + 3500); eq(order1.payment, "pending");
  ok(r.body.payUrl.startsWith("http://pay.test/" + order1.id + "-"));
  const t = [...tx.values()].at(-1);
  eq(t.amount, (2 * 18000 + 3500) * 100); ok(t.callback.endsWith(`/?order=${order1.id}`));
  eq((await call("GET", "/api/catalog")).body.stock["shirt|black|M"], 0);
  eq(order1.customer, undefined, "no personal details in the reply");
});

await test("sold-out size is refused", async () => {
  const r = await call("POST", "/api/orders", { via: "paystack", customer, items: [item()] });
  eq(r.status, 409); ok(/sold out/.test(r.body.error)); eq(r.body.soldOut, { key: "shirt|black|M", left: 0 });
});

await test("bad orders are refused with a clear reason", async () => {
  eq((await call("POST", "/api/orders", { via: "paystack", customer: { ...customer, email: "" }, items: [item({ size: "L" })] })).body.field, "email");
  eq((await call("POST", "/api/orders", { via: "paystack", customer: { ...customer, state: "Mars" }, items: [item({ size: "L" })] })).body.field, "state");
  eq((await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ design: "nope", size: "L" })] })).status, 409);
  eq((await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ qty: 0, size: "L" })] })).status, 400);
  eq((await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ qty: 21, size: "L" })] })).status, 400);
  eq((await call("POST", "/api/orders", { via: "cash", customer, items: [item({ size: "L" })] })).status, 400);
});

await test("unpaid reference stays unpaid", async () => {
  const ref = [...tx.keys()].find(k => k.startsWith(order1.id));
  const r = await call("GET", "/api/paystack?reference=" + encodeURIComponent(ref));
  eq(r.status, 200); eq(r.body.paid, false);
});

await test("an underpaid amount is not accepted", async () => {
  const ref = [...tx.keys()].find(k => k.startsWith(order1.id));
  Object.assign(tx.get(ref), { status: "success", paidAmount: 100 });
  const r = await call("GET", "/api/paystack?reference=" + encodeURIComponent(ref));
  eq(r.body.paid, false); eq(r.body.mismatch, true);
  delete tx.get(ref).paidAmount;
});

await test("paid reference marks the order paid, emails owner and customer", async () => {
  const ref = [...tx.keys()].find(k => k.startsWith(order1.id));
  const before = emails.length;
  const r = await call("GET", "/api/paystack?reference=" + encodeURIComponent(ref));
  eq(r.body.paid, true); eq(r.body.order.payment, "paid");
  const sent = emails.slice(before).map(e => e.to);
  ok(sent.includes("owner@example.com") && sent.includes("ada@example.com"), "emails: " + sent);
  const again = await call("GET", "/api/paystack?reference=" + encodeURIComponent(ref));
  eq(again.body.paid, true); eq(emails.length, before + 2, "no duplicate emails");
});

await test("webhook needs Paystack's signature", async () => {
  const raw = JSON.stringify({ event: "charge.success", data: { reference: "SVG-1-abcdef12" } });
  eq((await call("POST", "/api/paystack", new TextEncoder().encode(raw), { "content-type": "application/json", "x-paystack-signature": "bad" })).status, 401);
  const sig = createHmac("sha512", SECRET).update(raw).digest("hex");
  eq((await call("POST", "/api/paystack", new TextEncoder().encode(raw), { "content-type": "application/json", "x-paystack-signature": sig })).status, 200);
});

let order2;
await test("webhook confirms a payment the customer never returned from", async () => {
  const r = await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ size: "L", colour: "white" })] });
  order2 = r.body.order;
  const ref = [...tx.keys()].find(k => k.startsWith(order2.id));
  tx.get(ref).status = "success";
  const raw = JSON.stringify({ event: "charge.success", data: { reference: ref } });
  const sig = createHmac("sha512", SECRET).update(raw).digest("hex");
  eq((await call("POST", "/api/paystack", new TextEncoder().encode(raw), { "content-type": "application/json", "x-paystack-signature": sig })).status, 200);
  eq((await call("GET", "/api/orders?id=" + order2.id)).body.order.payment, "paid");
});

let wa;
await test("WhatsApp order gives a filled-in WhatsApp link", async () => {
  const r = await call("POST", "/api/orders", { via: "whatsapp", customer: { ...customer, email: "" }, items: [item({ garment: "sweater", colour: "red", size: "XL" })] });
  eq(r.status, 201); wa = r.body.order;
  ok(r.body.whatsappUrl.startsWith("https://wa.me/2348099990000?text="));
  ok(decodeURIComponent(r.body.whatsappUrl).includes(wa.id));
  eq(wa.total, 28000 + 3500);
});

await test("tracking shows status but no personal details", async () => {
  const r = await call("GET", "/api/orders?id=" + wa.id.toLowerCase());
  eq(r.status, 200); eq(r.body.order.id, wa.id);
  ok(!JSON.stringify(r.body).includes("Ada"), "name leaked");
  eq((await call("GET", "/api/orders?id=SVG-999999")).status, 404);
  eq((await call("GET", "/api/orders?id=hello")).status, 400);
});

await test("admin moves an order through the steps and marks it paid", async () => {
  eq((await call("POST", "/api/admin?action=order", { id: wa.id, payment: "paid" })).body.order.payment, "paid");
  eq((await call("POST", "/api/admin?action=order", { id: wa.id, status: "printing" })).body.order.status, "printing");
  eq((await call("POST", "/api/admin?action=order", { id: wa.id, note: "Rider booked" })).body.order.note, "Rider booked");
});

await test("cancelling gives stock back; restoring takes it again", async () => {
  eq((await call("POST", "/api/admin?action=order", { id: order1.id, status: "cancelled" })).body.order.status, "cancelled");
  eq((await call("GET", "/api/catalog")).body.stock["shirt|black|M"], 2);
  eq((await call("POST", "/api/admin?action=order", { id: order1.id, status: "new" })).body.order.status, "new");
  eq((await call("GET", "/api/catalog")).body.stock["shirt|black|M"], 0);
  eq((await call("POST", "/api/admin?action=order", { id: order1.id, status: "cancelled" })).status, 200);
});

await test("abandoned orders are cancelled after the hold time, paid ones are rescued", async () => {
  const a = (await call("POST", "/api/orders", { via: "paystack", customer, items: [item()] })).body.order;
  const b = (await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ size: "S" })] })).body.order;
  eq((await call("GET", "/api/catalog")).body.stock["shirt|black|M"], 1);
  tx.get([...tx.keys()].find(k => k.startsWith(b.id))).status = "success";
  const db = new pg.Client({ connectionString: dbUrl }); await db.connect();
  await db.query("update orders set created_at = now() - interval '3 hours', updated_at = now() - interval '3 hours' where id = any($1)", [[a.id, b.id]]);
  await db.end();
  eq((await call("GET", "/api/orders?task=cleanup")).status, 401);
  const r = await call("GET", "/api/orders?task=cleanup", undefined, { authorization: "Bearer cron-secret" });
  eq(r.body.cancelled, 1); eq(r.body.paid, 1);
  eq((await call("GET", "/api/orders?id=" + a.id)).body.order.status, "cancelled");
  eq((await call("GET", "/api/orders?id=" + b.id)).body.order.payment, "paid");
  eq((await call("GET", "/api/catalog")).body.stock["shirt|black|M"], 2);
});

await test("a customer can retry payment on the same order", async () => {
  const a = (await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ size: "XXL" })] })).body.order;
  const r = await call("POST", "/api/orders", { retry: a.id });
  eq(r.status, 200); ok(r.body.payUrl.includes(a.id));
  eq(tx.size >= 2, true);
});

await test("uploading a design publishes it to the shop; hiding removes it", async () => {
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  const up = await call("POST", "/api/admin?action=upload&name=Comeback", png, { "content-type": "image/png" });
  eq(up.status, 200); ok(up.body.url.startsWith("data:image/png;base64,"));
  const svgBad = new TextEncoder().encode('<svg onload="alert(1)"></svg>');
  eq((await call("POST", "/api/admin?action=upload", svgBad, { "content-type": "image/svg+xml" })).status, 400);
  const d = await call("POST", "/api/admin?action=design", { name: "The Comeback", note: "Down 3-0 at half time", image: up.body.url, live: true });
  eq(d.status, 200);
  const shop = (await call("GET", "/api/catalog")).body.designs;
  eq(shop[0].id, "the-comeback", "new design comes first");
  eq((await call("POST", "/api/admin?action=design", { id: "the-comeback", name: "The Comeback", note: "", image: up.body.url, live: false })).status, 200);
  ok(!(await call("GET", "/api/catalog")).body.designs.some(x => x.id === "the-comeback"));
  const again = await call("POST", "/api/admin?action=design", { name: "The Comeback", image: up.body.url });
  ok(again.body.catalog.designs.some(x => x.id === "the-comeback-2"), "second one gets its own id");
});

await test("hidden designs can't be ordered", async () => {
  const r = await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ design: "the-comeback", size: "L" })] });
  eq(r.status, 409);
});

await test("closing the shop stops new orders", async () => {
  await call("POST", "/api/admin?action=settings", { settings: { ...settings, whatsapp: "2348099990000", open: false } });
  const r = await call("POST", "/api/orders", { via: "paystack", customer, items: [item({ size: "L" })] });
  eq(r.status, 403);
  await call("POST", "/api/admin?action=settings", { settings: { ...settings, whatsapp: "2348099990000", open: true } });
});

await test("signing out ends the session", async () => {
  await call("POST", "/api/admin?action=logout", {});
  eq((await call("GET", "/api/admin?action=data")).status, 401);
});

await test("login is rate limited", async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await call("POST", "/api/admin?action=login", { password: "wrong" });
  eq(last.status, 429);
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) console.log("\napp log:\n" + appLog.slice(-3000));
app.kill(); fake.close();
await admin.query(`drop database if exists ${DB} with (force)`).catch(() => {});
await admin.end();
process.exit(failed ? 1 : 0);
