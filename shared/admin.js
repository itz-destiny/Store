/* Savage admin board: orders, print queue, designs (CMS), inventory and shop settings.
   Talks to /api/admin; every change is saved on the server. */
const $ = id => document.getElementById(id);
const DAY = 864e5;
const STEPS = ["new", "printing", "ready", "delivered", "cancelled"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

let DATA = null;           // {catalog, orders, setup}
let filter = "all", query = "";
let draft = null;          // settings being edited
let stockDraft = null;     // stock being edited
let dirty = false;

/* ---------- server ---------- */

async function api(action, body, raw) {
  const init = body === undefined ? {} : raw
    ? {method: "POST", headers: {"content-type": raw.type}, body: raw.data}
    : {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(body)};
  let r;
  try { r = await fetch(`/api/admin?action=${action}${raw?.query || ""}`, init); }
  catch { throw new Error("You seem to be offline. Check your connection."); }
  const out = await r.json().catch(() => ({}));
  if (r.status === 401 && action !== "login") { showGate(); throw new Error(out.error || "Please sign in again."); }
  if (!r.ok) throw new Error(out.error || "Something went wrong. Please try again.");
  return out;
}

function useCatalog(c) {
  DATA.catalog = c;
  applyCatalog(c);
}

async function load() {
  const out = await api("data");
  DATA = out;
  applyCatalog(out.catalog);
}

/* ---------- helpers ---------- */

let toastT;
function toast(t, bad) {
  const el = $("toast");
  el.textContent = t; el.classList.toggle("bad", !!bad); el.classList.add("on");
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove("on"), bad ? 4200 : 2600);
}
const live = o => o.status !== "cancelled";
const qtyOf = o => o.items.reduce((s, i) => s + i.qty, 0);
const ago = t => { const m = Math.round((Date.now() - t) / 6e4); return m < 60 ? `${Math.max(1, m)}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const thumbs = o => `<div class="thumbs">${o.items.slice(0, 3).map(i => `<i>${shirtSVG(i.garment, i.colour, i.design)}</i>`).join("")}</div>`;
const itemLine = i => esc(`${i.design_name} ${i.garment_label}`);
const statusPill = (o, btn) => `<${btn ? "button" : "span"} class="status" data-s="${o.status}" ${btn && o.status !== "cancelled" && o.status !== "delivered" ? `data-adv="${esc(o.id)}" title="Move to the next step"` : ""}>${STATUS_LABEL[o.status]}</${btn ? "button" : "span"}>`;
const payTag = o => `<span class="pay ${o.payment}">${o.payment === "paid" ? "Paid" : o.status === "cancelled" ? "Not paid" : "Awaiting payment"}</span>`;
const waLink = (o, text) => { let p = String(o.customer.phone).replace(/\D/g, ""); if (p.startsWith("0")) p = "234" + p.slice(1); return `https://wa.me/${p}?text=${encodeURIComponent(text)}`; };
const orders = () => DATA.orders;
const findOrder = id => DATA.orders.find(o => o.id === id);

/* ---------- views ---------- */

const NAV = [
  ["overview", "Overview", '<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>'],
  ["orders", "Orders", '<path d="M5 8h14l-1 12.5H6z"/><path d="M9 10V6.5a3 3 0 0 1 6 0V10"/>'],
  ["queue", "Print queue", '<path d="M7 9V3.5h10V9M7 17H4.5V9h15v8H17"/><path d="M7 14h10v6.5H7z"/>'],
  ["designs", "Designs", '<path d="M8.5 3 3 6.2l1.9 4.1 2.1-.9V21h10V9.4l2.1.9L21 6.2 15.5 3c-.5 1.6-1.9 2.6-3.5 2.6S9 4.6 8.5 3z"/>'],
  ["inventory", "Inventory", '<path d="M3.5 7.5 12 3l8.5 4.5v9L12 21l-8.5-4.5z"/><path d="M3.5 7.5 12 12l8.5-4.5M12 12v9"/>'],
  ["settings", "Settings", '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'],
];

function shell() {
  $("root").innerHTML = `<div class="app">
  <aside class="side">
    <div class="brand"><b>savage</b><span>Admin</span></div>
    ${NAV.map(([v, l, icon]) => `<a class="nav" href="#${v}" data-v="${v}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">${icon}</svg><span class="lbl">${l}</span>${v === "orders" ? '<span class="n" id="nNew"></span>' : ""}</a>`).join("")}
    <div class="foot">Signed in. Orders refresh on their own.<br><a href="./" target="_blank" rel="noopener">View the shop ↗</a><br><a href="#" id="out" style="color:var(--muted)">Sign out</a></div>
  </aside>
  <main class="main" id="main"></main>
</div>`;
  $("out").onclick = async e => { e.preventDefault(); await api("logout", {}).catch(() => {}); showGate(); };
}

function setupList() {
  const s = DATA.setup, c = DATA.catalog;
  const items = [
    [s.paystack, "Paystack payments", s.paystack ? `Connected in <b>${s.paystack && s.paystackMode}</b> mode.${s.paystackMode === "test" ? " Switch to your live secret key before launch." : ""}` : "Add <code>PAYSTACK_SECRET_KEY</code> in Vercel → Settings → Environment Variables, and set the webhook URL in Paystack to <code>" + location.origin + "/api/paystack</code>."],
    [!!c.whatsapp, "WhatsApp number", c.whatsapp ? `Orders and drop alerts go to +${esc(c.whatsapp)}.` : 'Add it under <a href="#settings">Settings</a> to turn on WhatsApp orders.'],
    [s.blob, "Artwork storage", s.blob ? "Vercel Blob is connected." : "Connect Vercel Blob (Vercel → Storage) so you can upload large artwork files."],
    [s.email, "New-order emails", s.email ? "You get an email for every new order." : "Optional: add <code>RESEND_API_KEY</code> and <code>NOTIFY_EMAIL</code> to get an email for every order."],
  ];
  if (items.every(i => i[0])) return "";
  return `<div class="setup"><h2>Finish setting up</h2><ul>${items.map(([ok, t, d]) => `<li class="${ok ? "ok" : "todo"}"><i>${ok ? "✓" : "!"}</i><span><b>${t}.</b> ${d}</span></li>`).join("")}</ul></div>`;
}

const V = {
  overview() {
    const os = orders().filter(live), today = os.filter(o => Date.now() - o.createdAt < DAY), week = os.filter(o => Date.now() - o.createdAt < 7 * DAY);
    const toPrint = os.filter(o => o.payment === "paid" && (o.status === "new" || o.status === "printing")).reduce((s, o) => s + qtyOf(o), 0);
    const pending = os.filter(o => o.payment === "pending");
    const sold = {}, names = {};
    os.forEach(o => o.items.forEach(i => { sold[i.design] = (sold[i.design] || 0) + i.qty; names[i.design] = i.design_name; }));
    const top = Object.entries(sold).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return `<div class="top"><h1>Overview</h1></div>
    ${setupList()}
    <div class="tiles">
      <div class="tile"><span>Orders today</span><b>${today.length}</b><small>${today.reduce((s, o) => s + qtyOf(o), 0)} items</small></div>
      <div class="tile"><span>Revenue, last 7 days</span><b>${naira(week.filter(o => o.payment === "paid").reduce((s, o) => s + o.total, 0))}</b><small>Paid orders only</small></div>
      <div class="tile"><span>Items to print</span><b>${toPrint}</b><small>Paid, not printed yet</small></div>
      <div class="tile"><span>Awaiting payment</span><b>${pending.length}</b><small>${naira(pending.reduce((s, o) => s + o.total, 0))} to collect</small></div>
    </div>
    <div class="cols">
      <div class="box"><h2>Latest orders <a href="#orders">See all →</a></h2>${table(orders().slice(0, 6), true)}</div>
      <div class="box"><h2>Best-selling designs</h2>${top.length ? `<ol class="rank">${top.map(([id, n], i) => `<li><span style="color:var(--faint);font-weight:800;width:14px">${i + 1}</span><div class="mini">${shirtSVG("shirt", "black", id)}</div><div><b>${esc(designById(id)?.name || names[id])}</b><span class="sub">${esc(designById(id)?.note || "No longer on sale")}</span></div><span class="cnt">${n} sold</span></li>`).join("")}</ol>` : `<div class="none">Sales will show here.</div>`}</div>
    </div>`;
  },

  orders() {
    const os = orders();
    const counts = {all: os.length, unpaid: os.filter(o => o.payment === "pending" && live(o)).length};
    STEPS.forEach(s => counts[s] = os.filter(o => o.status === s).length);
    const q = query.toLowerCase();
    const shown = os.filter(o => (filter === "all" || (filter === "unpaid" ? o.payment === "pending" && live(o) : o.status === filter)) &&
      (!q || o.id.toLowerCase().includes(q) || o.customer.name.toLowerCase().includes(q) || String(o.customer.phone).replace(/\D/g, "").includes(q.replace(/\D/g, "") || "~")));
    return `<div class="top"><h1>Orders</h1><input class="search" id="q" placeholder="Search order, name or phone" value="${esc(query)}"><button class="btn soft" id="csv">Export CSV</button></div>
    <div class="filters">${["all", "unpaid", ...STEPS].map(s => `<button class="fchip ${filter === s ? "on" : ""}" data-f="${s}">${s === "all" ? "All" : s === "unpaid" ? "Awaiting payment" : STATUS_LABEL[s]}<em>${counts[s]}</em></button>`).join("")}</div>
    <div class="box">${table(shown)}</div>`;
  },

  queue() {
    const groups = {};
    const open = orders().filter(o => o.status === "new" || o.status === "printing");
    open.filter(o => o.payment === "paid").forEach(o => o.items.forEach(i => {
      const k = `${i.design}|${i.garment}|${i.colour}`;
      (groups[k] = groups[k] || {...i, sizes: {}, orders: new Set(), n: 0});
      groups[k].sizes[i.size] = (groups[k].sizes[i.size] || 0) + i.qty; groups[k].n += i.qty; groups[k].orders.add(o.id);
    }));
    const unpaid = open.filter(o => o.payment !== "paid").length;
    const list = Object.values(groups).sort((a, b) => b.n - a.n);
    const sizeOrder = s => { const i = SIZES.indexOf(s); return i < 0 ? 99 : i; };
    return `<div class="top"><h1>Print queue</h1><span class="demo">${list.reduce((s, g) => s + g.n, 0)} items to print</span></div>
    ${unpaid ? `<p class="sub" style="margin:-12px 0 18px">${unpaid} unpaid order(s) are left out until they're paid.</p>` : ""}
    ${list.length ? `<div class="queue">${list.map(g => `<div class="qcard">
      <div class="art">${shirtSVG(g.garment, g.colour, g.design)}</div>
      <div><h3>${itemLine(g)}</h3><span class="sub">${esc(g.colour_name)} · ${g.n} to print · ${g.orders.size} order(s)</span></div>
      <div class="sizes">${Object.keys(g.sizes).sort((a, b) => sizeOrder(a) - sizeOrder(b)).map(s => `<span>${esc(s)} × ${g.sizes[s]}</span>`).join("")}</div>
      <button class="btn soft" data-dl="${esc(g.design)}|${esc(g.colour)}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 2v8m-3.5-3L8 10.5 11.5 7M3 13.5h10"/></svg>Download print file</button>
    </div>`).join("")}</div>` : `<div class="box none">Nothing to print right now.</div>`}`;
  },

  designs() {
    const sold = {};
    orders().filter(live).forEach(o => o.items.forEach(i => sold[i.design] = (sold[i.design] || 0) + i.qty));
    const n = DESIGNS.length;
    return `<div class="top"><h1>Designs</h1><button class="btn primary" id="up"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M8 3v10M3 8h10"/></svg>Upload new design</button></div>
    <p class="sub" style="margin:-12px 0 18px">The first design is the one shoppers see first. Hidden designs stay here but aren't on the shop.</p>
    ${n ? `<div class="designs">${DESIGNS.map((d, i) => `<div class="dcard ${d.live ? "" : "off"}"><div class="art">${shirtSVG("shirt", "black", d.id)}${d.trending ? `<span class="flag">Trending</span>` : ""}</div>
      <div class="body"><h3>${esc(d.name)}</h3><p>${esc(d.note)}${sold[d.id] ? ` · ${sold[d.id]} sold` : ""}</p>
      <div class="toggle">Live on shop<button class="sw ${d.live ? "on" : ""}" data-sw="${esc(d.id)}|live" aria-label="Live on shop"></button></div>
      <div class="toggle">Mark as trending<button class="sw ${d.trending ? "on" : ""}" data-sw="${esc(d.id)}|trending" aria-label="Trending"></button></div>
      <div class="acts"><button class="btn soft" data-edit="${esc(d.id)}">Edit</button><button class="btn soft" data-mv="${esc(d.id)}|-1" ${i ? "" : "disabled"} aria-label="Move earlier">←</button><button class="btn soft" data-mv="${esc(d.id)}|1" ${i < n - 1 ? "" : "disabled"} aria-label="Move later">→</button></div></div></div>`).join("")}</div>`
      : `<div class="box none">No designs yet. Upload your first one.</div>`}`;
  },

  inventory() {
    const gs = Object.entries(GARMENTS);
    stockDraft = stockDraft || {...DATA.catalog.stock};
    const held = {};
    orders().filter(o => o.payment === "pending" && live(o)).forEach(o => o.items.forEach(i => { const k = `${i.garment}|${i.colour}|${i.size}`; held[k] = (held[k] || 0) + i.qty; }));
    const heldTotal = Object.values(held).reduce((a, b) => a + b, 0);
    return `<div class="top"><h1>Inventory</h1></div>
    <p class="sub" style="margin:-12px 0 18px;line-height:1.6">Count your blank ${gs.map(([, g]) => esc(g.plural.toLowerCase())).join(" and ")} by colour and size. Every order takes from these counts, and a size shows as sold out on the shop when it reaches 0.<br>Leave a box empty if you don't want to track it (it never sells out).${heldTotal ? ` ${heldTotal} item(s) are held by unpaid orders and come back if those orders are cancelled.` : ""}</p>
    ${gs.map(([gid, g]) => `<div class="panelbox"><h2>${esc(g.plural)}${g.live ? "" : ' <span class="sub" style="display:inline">(not on sale)</span>'}</h2>
      <div class="grid"><table><thead><tr><th>Colour</th>${SIZES.map(s => `<th>${esc(s)}</th>`).join("")}<th></th></tr></thead><tbody>
      ${COLOURS.map(c => `<tr><td style="white-space:nowrap"><span class="sw-dot" style="background:${c.hex}"></span>${esc(c.name)}${c.live ? "" : ' <span class="sub" style="display:inline">(hidden)</span>'}</td>
        ${SIZES.map(s => { const k = `${gid}|${c.id}|${s}`, v = stockDraft[k]; return `<td><input inputmode="numeric" data-st="${esc(k)}" value="${v === null || v === undefined ? "" : v}" placeholder="∞" class="${v !== null && v !== undefined && v <= 0 ? "zero" : ""}" title="${held[k] ? held[k] + " held by unpaid orders" : ""}"></td>`; }).join("")}
        <td><button class="add" data-fill="${esc(gid)}|${esc(c.id)}">Fill row</button></td></tr>`).join("")}
      </tbody></table></div></div>`).join("")}
    <div class="savebar"><span id="stDirty"></span><button class="btn soft" id="stReset">Undo changes</button><button class="btn primary" id="stSave">Save inventory</button></div>`;
  },

  settings() {
    draft = draft || structuredClone(DATA.catalog.settings);
    const d = draft, opt = (v, cur) => `<option value="${v}"${String(v) === String(cur) ? " selected" : ""}>`;
    return `<div class="top"><h1>Settings</h1><button class="btn soft" id="out2">Sign out</button></div>
    <div class="panelbox"><h2>Shop</h2><p>Close the shop to pause new orders. Shoppers can still browse and track orders.</p>
      <div class="rowf"><label class="chk" style="padding:0"><input type="checkbox" data-k="open" ${d.open ? "checked" : ""}>Taking orders</label></div>
      <div class="rowf"><label><span>Message when closed</span><input class="inp" data-k="closedNote" value="${esc(d.closedNote)}" maxlength="200"></label></div>
      <div class="rowf"><label><span>WhatsApp number for orders, in international format</span><input class="inp" data-k="whatsapp" value="${esc(d.whatsapp)}" placeholder="2348012345678" inputmode="tel"></label></div>
    </div>

    <div class="panelbox"><h2>Garments and prices</h2><p>Prices are in naira.</p>
      ${Object.entries(d.garments).map(([id, g]) => `<div class="rowf">
        <label><span>Name</span><input class="inp" data-k="garments.${id}.label" value="${esc(g.label)}" maxlength="30"></label>
        <label><span>Plural (tab name)</span><input class="inp" data-k="garments.${id}.plural" value="${esc(g.plural)}" maxlength="30"></label>
        <label class="narrow"><span>Price (₦)</span><input class="inp" data-k="garments.${id}.price" data-num value="${g.price}" inputmode="numeric"></label>
        <label class="chk"><input type="checkbox" data-k="garments.${id}.live" ${g.live ? "checked" : ""}>On sale</label></div>`).join("")}
    </div>

    <div class="panelbox"><h2>Colours</h2><p>The garment colour, then the colours the built-in designs are printed in on it: main text, silhouettes, and highlights. Uploaded artwork keeps its own colours.</p>
      ${d.colours.map((c, i) => `<div class="rowf">
        <label><span>Name</span><input class="inp" data-k="colours.${i}.name" value="${esc(c.name)}" maxlength="30"></label>
        <label class="narrow" style="flex-basis:auto"><span>Garment</span><input type="color" data-k="colours.${i}.hex" value="${c.hex}"></label>
        <label class="narrow" style="flex-basis:auto"><span>Text</span><input type="color" data-k="colours.${i}.ink.text" value="${c.ink.text}"></label>
        <label class="narrow" style="flex-basis:auto"><span>Accent</span><input type="color" data-k="colours.${i}.ink.accent" value="${c.ink.accent}"></label>
        <label class="narrow" style="flex-basis:auto"><span>Highlight</span><input type="color" data-k="colours.${i}.ink.hi" value="${c.ink.hi}"></label>
        <label class="chk"><input type="checkbox" data-k="colours.${i}.live" ${c.live ? "checked" : ""}>On sale</label>
        <button class="del" data-rm="colours|${i}" aria-label="Remove colour">✕</button></div>`).join("")}
      <button class="add" data-addrow="colours">+ Add colour</button>
    </div>

    <div class="panelbox"><h2>Sizes</h2><p>In the order they appear on the shop.</p>
      <div class="rowf">${d.sizes.map((z, i) => `<label class="narrow" style="flex:0 0 auto"><span>&nbsp;</span><span style="display:flex;gap:6px;align-items:center"><input class="inp" style="width:70px" data-k="sizes.${i}.id" value="${esc(z.id)}" maxlength="6"><label class="chk" style="padding:0"><input type="checkbox" data-k="sizes.${i}.live" ${z.live ? "checked" : ""}>On</label><button class="del" style="margin:0" data-rm="sizes|${i}" aria-label="Remove size">✕</button></span></label>`).join("")}</div>
      <button class="add" data-addrow="sizes">+ Add size</button>
    </div>

    <div class="panelbox"><h2>Delivery</h2><p>Shoppers pick one of these at checkout. The last one is a good place for "Other state".</p>
      ${d.delivery.map((a, i) => `<div class="rowf">
        <label><span>Area</span><input class="inp" data-k="delivery.${i}.state" value="${esc(a.state)}" maxlength="40"></label>
        <label class="narrow"><span>Fee (₦)</span><input class="inp" data-k="delivery.${i}.fee" data-num value="${a.fee}" inputmode="numeric"></label>
        <button class="del" data-rm="delivery|${i}" aria-label="Remove area">✕</button></div>`).join("")}
      <button class="add" data-addrow="delivery">+ Add area</button>
    </div>

    <div class="panelbox"><h2>Orders</h2><p>Unpaid orders hold their items, then are cancelled and the stock goes back.</p>
      <div class="rowf">
        <label><span>Most of one item per order</span><input class="inp" data-k="maxQty" data-num value="${d.maxQty}" inputmode="numeric"></label>
        <label><span>Hours to wait for a Paystack payment</span><input class="inp" data-k="holdHours.paystack" data-num value="${d.holdHours.paystack}" inputmode="numeric"></label>
        <label><span>Hours to wait for a WhatsApp payment</span><input class="inp" data-k="holdHours.whatsapp" data-num value="${d.holdHours.whatsapp}" inputmode="numeric"></label>
      </div>
    </div>

    <div class="panelbox"><h2>Next drops</h2><p>Shown in the shop's "Next drops" panel, with a countdown.</p>
      <div class="rowf"><label><span>Message</span><input class="inp" data-k="drops.note" value="${esc(d.drops.note)}" maxlength="400"></label></div>
      <div class="rowf">
        <label><span>Countdown to every</span><select class="inp" data-k="drops.day" data-num>${DAYS.map((n, i) => `${opt(i, d.drops.day)}${n}</option>`).join("")}</select></label>
        <label><span>At</span><select class="inp" data-k="drops.hour" data-num>${Array.from({length: 24}, (_, h) => `${opt(h, d.drops.hour)}${String(h).padStart(2, "0")}:00</option>`).join("")}</select></label>
      </div>
      ${d.drops.items.map((x, i) => `<div class="rowf">
        <label><span>Drop</span><input class="inp" data-k="drops.items.${i}.title" value="${esc(x.title)}" maxlength="60"></label>
        <label><span>Details</span><input class="inp" data-k="drops.items.${i}.sub" value="${esc(x.sub)}" maxlength="80"></label>
        <button class="del" data-rm="drops.items|${i}" aria-label="Remove drop">✕</button></div>`).join("")}
      <button class="add" data-addrow="drops.items">+ Add drop</button>
    </div>

    <div class="panelbox"><h2>Policies</h2><p>Shown at <a href="policies" target="_blank" rel="noopener" style="color:var(--mustard)">${location.origin}/policies</a> and linked from checkout. Start a heading with ## . Check these say what your shop really does.</p>
      <textarea class="inp" data-k="policies" rows="14">${esc(d.policies)}</textarea>
    </div>
    <div class="savebar"><span id="setDirty"></span><button class="btn soft" id="setReset">Undo changes</button><button class="btn primary" id="setSave">Save settings</button></div>`;
  },
};

function table(os, compact) {
  if (!os.length) return `<div class="none">No orders here yet.</div>`;
  return `<table><thead><tr><th>Order</th><th>Customer</th><th class="${compact ? "hide-sm" : ""}">Items</th><th class="hide-sm">Total</th>${compact ? "" : `<th class="hide-sm">Payment</th>`}<th>Status</th></tr></thead><tbody>
  ${os.map(o => `<tr data-o="${esc(o.id)}">
    <td><span class="oid">${esc(o.id)}</span><span class="sub">${ago(o.createdAt)} · ${o.via === "paystack" ? "Paystack" : "WhatsApp"}</span></td>
    <td>${esc(o.customer.name)}<span class="sub">${esc(o.customer.state)}</span></td>
    <td class="${compact ? "hide-sm" : ""}"><div class="items">${thumbs(o)}<span class="sub">${qtyOf(o)} item${qtyOf(o) > 1 ? "s" : ""}</span></div></td>
    <td class="hide-sm"><b>${naira(o.total)}</b></td>
    ${compact ? "" : `<td class="hide-sm">${payTag(o)}</td>`}
    <td>${statusPill(o, true)}</td></tr>`).join("")}</tbody></table>`;
}

/* ---------- order drawer ---------- */

function openOrder(id) {
  const o = findOrder(id); if (!o) return;
  const next = STATUSES[STATUSES.indexOf(o.status) + 1];
  const c = o.customer;
  $("drawer").innerHTML = `<div class="dh"><div><h2>${esc(o.id)}</h2><span class="sub">${new Date(o.createdAt).toLocaleString("en-NG", {dateStyle: "medium", timeStyle: "short"})} · via ${o.via === "paystack" ? "Paystack" : "WhatsApp"}</span></div><button class="x" data-close aria-label="Close">✕</button></div>
  <div class="db">
    <div class="sect"><h4>Status</h4><div class="stepper">${STEPS.map(s => `<button class="${s === o.status ? "on" : ""}" data-set="${s}">${STATUS_LABEL[s]}</button>`).join("")}</div></div>
    <div class="sect"><h4>Customer</h4><div class="kv"><span>Name</span><b>${esc(c.name)}</b><span>WhatsApp</span><span style="color:#fff">${esc(c.phone)}</span>${c.email ? `<span>Email</span><a href="mailto:${esc(c.email)}" style="color:#fff">${esc(c.email)}</a>` : ""}<span>Deliver to</span><span style="color:#fff">${esc(c.address)}, ${esc(c.state)}</span></div></div>
    <div class="sect"><h4>Items</h4>${o.items.map(i => `<div class="ditem"><div class="mini">${shirtSVG(i.garment, i.colour, i.design)}</div>
      <div class="meta"><b>${i.qty}× ${itemLine(i)}</b><span class="sub">${esc(i.colour_name)} · Size ${esc(i.size)} · ${naira(i.price * i.qty)}</span></div>
      ${designById(i.design) ? `<a href="#" data-dl="${esc(i.design)}|${esc(i.colour)}">Print file</a>` : ""}</div>`).join("")}</div>
    <div class="sect"><h4>Payment</h4><div class="kv"><span>Items</span><span style="color:#fff">${naira(o.subtotal)}</span><span>Delivery</span><span style="color:#fff">${naira(o.delivery)}</span><span>Total</span><b>${naira(o.total)}</b><span>Status</span>${payTag(o)}${o.paystackRef ? `<span>Reference</span><span style="color:#fff">${esc(o.paystackRef)}</span>` : ""}</div></div>
    <div class="sect"><h4>Notes</h4><textarea class="notefield" id="onote" placeholder="Only you see these">${esc(o.note)}</textarea></div>
    ${o.payment === "paid" ? `<div class="sect"><a href="#" class="sub" data-unpay style="color:var(--faint)">Mark as not paid</a></div>` : ""}
  </div>
  <div class="df">
    <a class="btn wa" href="${waLink(o, `Hi ${c.name.split(" ")[0]}, it's Savage about order ${o.id}. `)}" target="_blank" rel="noopener">WhatsApp customer</a>
    ${o.status === "cancelled" ? "" : o.payment === "pending" ? `<button class="btn soft" data-paid>Mark as paid</button>` : next ? `<button class="btn primary" data-set="${next}">Move to ${STATUS_LABEL[next]}</button>` : ""}
  </div>`;
  $("drawer").dataset.o = id;
  $("drawer").classList.add("on"); $("scrim").classList.add("on");
  $("onote").onchange = () => change(id, {note: $("onote").value}, "Note saved");
}

async function change(id, patch, msg) {
  if (patch.status === "cancelled" && !confirm(`Cancel ${id}? Its items go back into stock.`)) return;
  try {
    const {order} = await api("order", {id, ...patch});
    const i = DATA.orders.findIndex(o => o.id === id);
    if (i >= 0) DATA.orders[i] = order;
    if (patch.status === "cancelled" || findOrder(id)?.status === "cancelled" || patch.status) {
      // stock may have changed
      const out = await api("data"); DATA = out; applyCatalog(out.catalog); stockDraft = null;
    }
    render();
    if ($("drawer").classList.contains("on") && $("drawer").dataset.o === id) openOrder(id);
    toast(msg || `${id} → ${STATUS_LABEL[order.status]}`);
  } catch (e) { toast(e.message, true); }
}

function closeAll() { $("drawer").classList.remove("on"); $("modal").classList.remove("on"); $("scrim").classList.remove("on"); }

/* ---------- print files ---------- */

function downloadArt(designId, colourId) {
  const d = designById(designId);
  if (!d) return toast("That design was deleted", true);
  if (d.kind !== "builtin" && d.image) {
    const a = document.createElement("a");
    a.href = d.image; a.target = "_blank"; a.rel = "noopener"; a.download = `savage-${designId}`;
    a.click();
    return;
  }
  const svg = artSVG(designId, colourId, 'width="3000" height="3400"');
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([svg], {type: "image/svg+xml"}));
  a.download = `savage-${designId}-${colourId}.svg`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportCSV() {
  const cols = ["Order", "Date", "Status", "Payment", "Via", "Name", "Phone", "Email", "State", "Address", "Items", "Subtotal", "Delivery", "Total", "Note"];
  const q = v => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = orders().map(o => [o.id, new Date(o.createdAt).toISOString(), o.status, o.payment, o.via, o.customer.name, o.customer.phone, o.customer.email, o.customer.state, o.customer.address,
    o.items.map(i => `${i.qty}x ${i.design_name} ${i.garment_label} ${i.colour_name} ${i.size}`).join("; "), o.subtotal, o.delivery, o.total, o.note].map(q).join(","));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + [cols.join(","), ...rows].join("\n")], {type: "text/csv"}));
  a.download = `savage-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
}

/* ---------- design editor ---------- */

/* big raster files are scaled down in the browser so they fit the 4 MB upload limit */
async function prepareFile(file) {
  if (file.type === "image/svg+xml" || file.size <= 4_000_000) return file;
  const img = await createImageBitmap(file);
  for (let max = 3000; max >= 1200; max -= 600) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const cv = Object.assign(document.createElement("canvas"), {width: Math.round(img.width * k), height: Math.round(img.height * k)});
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, "image/png"));
    if (blob.size <= 4_000_000) return blob;
  }
  throw new Error("That image is too big. Please export it at 3000px or less.");
}

function openDesign(id) {
  const d = id ? designById(id) : null;
  const isImage = !d || d.kind !== "builtin";
  $("modal").innerHTML = `<div class="dh"><h2>${d ? "Edit design" : "Upload new design"}</h2><button class="x" data-close aria-label="Close">✕</button></div>
  <div class="db">
    <div class="msg" id="umsg"></div>
    <label class="field"><span>Design name</span><input type="text" id="un" maxlength="40" placeholder="e.g. The Comeback" value="${esc(d?.name || "")}"></label>
    <label class="field"><span>Short description</span><input type="text" id="unote" maxlength="120" placeholder="e.g. The night it all turned" value="${esc(d?.note || "")}"></label>
    ${isImage ? `<label class="field"><span>Artwork (transparent PNG or SVG, up to 4 MB, portrait works best)</span><div class="drop" id="ud">${d?.image ? `<img src="${esc(d.image)}" alt="">` : "Click to choose a file"}</div></label><input type="file" id="uf" hidden accept="image/png,image/svg+xml,image/webp,image/jpeg">`
      : `<p class="sub" style="margin-bottom:14px">This is a built-in design drawn in code, so its artwork can't be replaced. You can hide it and upload a new one instead.</p>`}
    <div class="toggle">Live on shop<button class="sw ${!d || d.live ? "on" : ""}" id="ulive" aria-label="Live on shop"></button></div>
    <div class="toggle">Mark as trending<button class="sw ${d?.trending ? "on" : ""}" id="utrend" aria-label="Trending"></button></div>
    ${d ? `<p style="margin-top:14px"><a href="#" class="danger" id="udel" style="font-size:13px;font-weight:700">Delete this design</a></p>` : ""}
  </div>
  <div class="df"><button class="btn soft" data-close>Cancel</button><button class="btn primary" id="ugo">${d ? "Save" : "Publish design"}</button></div>`;
  let file = null;
  ["ulive", "utrend"].forEach(k => $(k).onclick = () => $(k).classList.toggle("on"));
  if (isImage) {
    $("uf").onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      file = f; $("ud").innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`;
    };
    $("ud").onclick = e => { e.preventDefault(); $("uf").click(); };
  }
  if ($("udel")) $("udel").onclick = async e => {
    e.preventDefault();
    if (!confirm(`Delete ${d.name}? Old orders keep their details, but you can't download its print file any more. Hiding it is usually better.`)) return;
    try { const out = await api("design-delete", {id: d.id}); useCatalog(out.catalog); closeAll(); render(); toast(`${d.name} deleted`); }
    catch (err) { toast(err.message, true); }
  };
  $("ugo").onclick = async () => {
    const name = $("un").value.trim(), btn = $("ugo");
    if (name.length < 2) { $("umsg").textContent = "Give the design a name."; return; }
    if (!d && !file) { $("umsg").textContent = "Choose an artwork file."; return; }
    btn.disabled = true; btn.textContent = file ? "Uploading…" : "Saving…"; $("umsg").textContent = "";
    try {
      let image;
      if (file) {
        const ready = await prepareFile(file);
        const up = await api("upload", null, {type: ready.type || "image/png", data: ready, query: `&name=${encodeURIComponent(name)}`});
        image = up.url;
      }
      const out = await api("design", {id: d?.id, name, note: $("unote").value.trim(), live: $("ulive").classList.contains("on"), trending: $("utrend").classList.contains("on"), image});
      useCatalog(out.catalog); closeAll(); render();
      toast(d ? "Saved" : `${name} is ${$("ulive").classList.contains("on") ? "live. Shoppers can wear it now." : "saved, hidden from the shop."}`);
    } catch (e) {
      $("umsg").textContent = e.message; btn.disabled = false; btn.textContent = d ? "Save" : "Publish design";
    }
  };
  $("modal").classList.add("on"); $("scrim").classList.add("on");
}

async function quickToggle(id, key) {
  const d = designById(id); if (!d) return;
  try {
    const out = await api("design", {id, name: d.name, note: d.note, live: key === "live" ? !d.live : d.live, trending: key === "trending" ? !d.trending : d.trending});
    useCatalog(out.catalog); render();
  } catch (e) { toast(e.message, true); }
}

async function move(id, dir) {
  const ids = DESIGNS.map(d => d.id), i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  try { const out = await api("design-sort", {ids}); useCatalog(out.catalog); render(); }
  catch (e) { toast(e.message, true); }
}

/* ---------- settings + inventory editing ---------- */

function setPath(obj, path, value) {
  const keys = path.split("."), last = keys.pop();
  let o = obj; for (const k of keys) o = o[k];
  o[last] = value;
}
function markDirty(id) { dirty = true; const el = $(id); if (el) el.textContent = "Unsaved changes"; }

const NEW_ROW = {
  colours: () => ({id: "", name: "New colour", hex: "#444444", ink: {text: "#FFFFFF", accent: "#B11E16", hi: "#F2C14E"}, live: false}),
  sizes: () => ({id: "", live: true}),
  delivery: () => ({state: "", fee: 5000}),
  "drops.items": () => ({title: "", sub: ""}),
};

async function saveSettings() {
  const btn = $("setSave"); btn.disabled = true; btn.textContent = "Saving…";
  try {
    const out = await api("settings", {settings: draft});
    DATA.catalog.settings = out.settings;
    const data = await api("data"); DATA = data; applyCatalog(data.catalog);
    draft = null; dirty = false; render(); toast("Settings saved. The shop is updated.");
  } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = "Save settings"; }
}

async function saveStock() {
  const btn = $("stSave"); btn.disabled = true; btn.textContent = "Saving…";
  const rows = [];
  for (const gid of Object.keys(GARMENTS)) for (const c of COLOURS) for (const s of SIZES) {
    const k = `${gid}|${c.id}|${s}`, v = stockDraft[k];
    rows.push({garment: gid, colour: c.id, size: s, qty: v === undefined || v === null || v === "" ? null : Number(v)});
  }
  try {
    const out = await api("stock", {rows});
    useCatalog(out.catalog); stockDraft = null; dirty = false; render(); toast("Inventory saved");
  } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = "Save inventory"; }
}

/* ---------- routing + events ---------- */

function view() { return location.hash.slice(1) || "overview"; }
function render() {
  if (!DATA) return;
  const v = V[view()] ? view() : "overview";
  document.querySelectorAll(".nav").forEach(n => n.classList.toggle("on", n.dataset.v === v));
  const main = $("main"), y = scrollY;
  main.innerHTML = V[v]();
  const nNew = orders().filter(o => o.status === "new" && o.payment === "paid").length;
  $("nNew").textContent = nNew || "";
  document.title = (nNew ? `(${nNew}) ` : "") + "Savage Admin";
  const q = $("q");
  if (q) q.oninput = () => { query = q.value; const pos = q.selectionStart; render(); const n = $("q"); n.focus(); n.setSelectionRange(pos, pos); };
  if ($("up")) $("up").onclick = () => openDesign(null);
  if ($("csv")) $("csv").onclick = exportCSV;
  if (v === "settings") {
    $("setSave").onclick = saveSettings;
    $("out2").onclick = () => $("out").click();
    $("setReset").onclick = () => { draft = null; dirty = false; render(); };
    if (dirty) markDirty("setDirty");
  }
  if (v === "inventory") {
    $("stSave").onclick = saveStock;
    $("stReset").onclick = () => { stockDraft = null; dirty = false; render(); };
    if (dirty) markDirty("stDirty");
  }
  scrollTo(0, y);
}

function leaving() { return dirty && !confirm("You have unsaved changes. Leave without saving?"); }
let lastHash = location.hash;
addEventListener("hashchange", () => {
  if (leaving()) { history.replaceState(null, "", lastHash || "#overview"); return; }
  lastHash = location.hash; dirty = false; draft = null; stockDraft = null; closeAll(); render();
});
addEventListener("beforeunload", e => { if (dirty) { e.preventDefault(); e.returnValue = ""; } });
$("scrim").onclick = closeAll;
addEventListener("keydown", e => { if (e.key === "Escape") closeAll(); });

document.addEventListener("input", e => {
  const t = e.target;
  if (t.dataset.k && draft) {
    let v = t.type === "checkbox" ? t.checked : t.value;
    if (t.dataset.num !== undefined) v = v === "" ? "" : Number(String(v).replace(/[^\d.-]/g, ""));
    if (t.type === "color") v = v.toUpperCase();
    setPath(draft, t.dataset.k, v);
    markDirty("setDirty");
  }
  if (t.dataset.st && stockDraft) {
    const raw = t.value.replace(/[^\d-]/g, "");
    stockDraft[t.dataset.st] = raw === "" ? null : Number(raw);
    t.classList.toggle("zero", raw !== "" && Number(raw) <= 0);
    markDirty("stDirty");
  }
});
document.addEventListener("change", e => { if (e.target.type === "checkbox" || e.target.tagName === "SELECT") e.target.dispatchEvent(new Event("input", {bubbles: true})); });

document.addEventListener("click", e => {
  const t = e.target;
  const adv = t.closest("[data-adv]");
  if (adv) { e.stopPropagation(); const o = findOrder(adv.dataset.adv); const n = STATUSES[STATUSES.indexOf(o.status) + 1]; if (n) change(o.id, {status: n}); return; }
  const set = t.closest("[data-set]");
  if (set) { change($("drawer").dataset.o, {status: set.dataset.set}); return; }
  if (t.closest("[data-paid]")) { change($("drawer").dataset.o, {payment: "paid"}, "Marked as paid"); return; }
  if (t.closest("[data-unpay]")) { e.preventDefault(); if (confirm("Mark this order as not paid?")) change($("drawer").dataset.o, {payment: "pending"}, "Marked as not paid"); return; }
  const dl = t.closest("[data-dl]");
  if (dl) { e.preventDefault(); const [d, c] = dl.dataset.dl.split("|"); downloadArt(d, c); return; }
  if (t.closest("[data-close]")) { closeAll(); return; }
  const row = t.closest("tr[data-o]");
  if (row) { openOrder(row.dataset.o); return; }
  const f = t.closest("[data-f]");
  if (f) { filter = f.dataset.f; render(); return; }
  const sw = t.closest("[data-sw]");
  if (sw) { const [id, key] = sw.dataset.sw.split("|"); quickToggle(id, key); return; }
  const ed = t.closest("[data-edit]");
  if (ed) { openDesign(ed.dataset.edit); return; }
  const mv = t.closest("[data-mv]");
  if (mv) { const [id, dir] = mv.dataset.mv.split("|"); move(id, Number(dir)); return; }
  const rm = t.closest("[data-rm]");
  if (rm && draft) { const [path, i] = rm.dataset.rm.split("|"); path.split(".").reduce((o, k) => o[k], draft).splice(Number(i), 1); markDirty("setDirty"); render(); return; }
  const ad = t.closest("[data-addrow]");
  if (ad && draft) { const path = ad.dataset.addrow; path.split(".").reduce((o, k) => o[k], draft).push(NEW_ROW[path]()); markDirty("setDirty"); render(); return; }
  const fill = t.closest("[data-fill]");
  if (fill && stockDraft) {
    const v = prompt("Set every size in this row to:", "10");
    if (v === null) return;
    const n = v.trim() === "" ? null : Math.round(Number(v));
    if (n !== null && !Number.isFinite(n)) return;
    const [g, c] = fill.dataset.fill.split("|");
    SIZES.forEach(s => stockDraft[`${g}|${c}|${s}`] = n);
    dirty = true; render(); markDirty("stDirty");
  }
});

/* new orders arrive on their own while the board is open */
let polling;
function startPolling() {
  clearInterval(polling);
  polling = setInterval(async () => {
    if (document.hidden || !DATA) return;
    try {
      const {orders: list} = await api("orders");
      const known = new Set(DATA.orders.map(o => o.id));
      const fresh = list.filter(o => !known.has(o.id));
      const changed = fresh.length || list.some(o => { const k = findOrder(o.id); return k && (k.status !== o.status || k.payment !== o.payment); });
      DATA.orders = list;
      if (changed && !dirty && !$("modal").classList.contains("on")) {
        render();
        if ($("drawer").classList.contains("on")) openOrder($("drawer").dataset.o);
      }
      if (fresh.length) toast(fresh.length === 1 ? `New order ${fresh[0].id} · ${naira(fresh[0].total)}` : `${fresh.length} new orders`);
    } catch {}
  }, 30_000);
}

/* ---------- sign in ---------- */

function showGate(needsPassword) {
  clearInterval(polling);
  DATA = null; closeAll();
  $("root").innerHTML = needsPassword
    ? `<div class="gate"><div class="card"><div class="brand"><b>savage</b><span>Admin</span></div><h1>Almost there</h1>
        <p>To turn on the admin board, add an environment variable called <code>ADMIN_PASSWORD</code> in your Vercel project (Settings → Environment Variables), then redeploy.</p>
        <a class="btn soft" href="./">← Back to the shop</a></div></div>`
    : `<div class="gate"><form id="login"><div class="brand"><b>savage</b><span>Admin</span></div><h1>Sign in</h1>
        <p>Enter the admin password.</p><div class="msg" id="lmsg"></div>
        <input class="inp" type="password" id="pw" autocomplete="current-password" placeholder="Password" style="margin-bottom:14px" required>
        <button class="btn primary" id="lgo">Sign in</button></form></div>`;
  if (needsPassword) return;
  $("pw").focus();
  $("login").onsubmit = async e => {
    e.preventDefault();
    $("lgo").disabled = true; $("lgo").textContent = "Signing in…";
    try { await api("login", {password: $("pw").value}); await start(); }
    catch (err) { $("lmsg").textContent = err.message; $("lgo").disabled = false; $("lgo").textContent = "Sign in"; }
  };
}

async function start() {
  $("root").innerHTML = `<div class="loading">Loading…</div>`;
  try {
    await load();
  } catch (e) {
    if (!DATA && $("root").querySelector(".loading")) $("root").innerHTML = `<div class="gate"><div class="card"><div class="brand"><b>savage</b><span>Admin</span></div><h1>Can't load the board</h1><p>${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></div></div>`;
    return;
  }
  shell(); render(); startPolling();
}

(async () => {
  try {
    const r = await fetch("/api/admin?action=me");
    const me = await r.json();
    if (me.needsPassword) return showGate(true);
    if (!me.signedIn) return showGate(false);
    start();
  } catch {
    $("root").innerHTML = `<div class="gate"><div class="card"><h1>Can't reach the shop</h1><p>Check your connection and refresh.</p></div></div>`;
  }
})();
