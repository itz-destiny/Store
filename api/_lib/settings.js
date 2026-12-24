/* Shop settings: the defaults the shop starts with, and the checks applied when
   the admin saves new ones. Everything here is editable from the admin board. */
import { HttpError } from "./http.js";

export const GARMENT_IDS = ["shirt", "sweater"]; // each has its own model photos, so the set is fixed

export const DEFAULT_SETTINGS = {
  open: true,
  closedNote: "We're restocking. Orders open again soon.",
  whatsapp: "",
  garments: {
    shirt: { label: "Shirt", plural: "Shirts", price: 18000, live: true },
    sweater: { label: "Sweater", plural: "Sweaters", price: 28000, live: true },
  },
  colours: [
    { id: "black", name: "Black", hex: "#151414", ink: { text: "#ffffff", accent: "#B11E16", hi: "#F2C14E" }, live: true },
    { id: "mustard", name: "Mustard", hex: "#F4B62C", ink: { text: "#2e2e2e", accent: "#9E1B14", hi: "#9E1B14" }, live: true },
    { id: "white", name: "White", hex: "#F4F2EE", ink: { text: "#1d1d1d", accent: "#B11E16", hi: "#B11E16" }, live: true },
    { id: "red", name: "Red", hex: "#8E1B14", ink: { text: "#ffffff", accent: "#F2C14E", hi: "#F2C14E" }, live: true },
  ],
  sizes: [
    { id: "S", live: true },
    { id: "M", live: true },
    { id: "L", live: true },
    { id: "XL", live: true },
    { id: "XXL", live: true },
  ],
  delivery: [
    { state: "Lagos", fee: 3500 },
    { state: "Abuja (FCT)", fee: 5000 },
    { state: "Rivers", fee: 5000 },
    { state: "Oyo", fee: 5000 },
    { state: "Ogun", fee: 5000 },
    { state: "Enugu", fee: 5000 },
    { state: "Kano", fee: 5000 },
    { state: "Other state", fee: 5000 },
  ],
  maxQty: 20,
  // unpaid orders hold their stock this long, then they are cancelled and the stock goes back
  holdHours: { paystack: 2, whatsapp: 48 },
  drops: {
    note: "New moments drop every Saturday at 8pm, straight after the big games. Limited prints, then they're gone.",
    day: 6,
    hour: 20,
    items: [
      { title: "Derby Day pack", sub: "Saturday · 3 designs" },
      { title: "The Comeback", sub: "Sunday · 1 design" },
      { title: "Mystery moment", sub: "Whenever football goes mad" },
    ],
  },
  policies: [
    "## Delivery",
    "Every order is printed for you after payment. Printing takes 2 to 3 working days. Delivery in Lagos takes 1 to 2 working days after printing, and 3 to 5 working days to other states.",
    "",
    "## Returns and exchanges",
    "If your order arrives damaged, misprinted or in the wrong size, message us on WhatsApp within 7 days of delivery with your order number and a photo, and we will replace it free of charge. Because every piece is printed to order, we can't take returns for a change of mind.",
    "",
    "## Payments",
    "Card, bank transfer and USSD payments are handled securely by Paystack. We never see or store your card details.",
    "",
    "## Privacy",
    "We use your name, phone number, email and address only to make and deliver your order and to send you updates about it. We don't sell or share your details with anyone except the rider delivering your order.",
  ].join("\n"),
};

const clone = (v) => JSON.parse(JSON.stringify(v));

/* stored settings may be from an older version: fill in anything missing */
export function withDefaults(stored) {
  const s = { ...clone(DEFAULT_SETTINGS), ...(stored || {}) };
  s.garments = { ...clone(DEFAULT_SETTINGS.garments), ...(stored?.garments || {}) };
  for (const id of Object.keys(s.garments)) if (!GARMENT_IDS.includes(id)) delete s.garments[id];
  s.holdHours = { ...DEFAULT_SETTINGS.holdHours, ...(stored?.holdHours || {}) };
  s.drops = { ...clone(DEFAULT_SETTINGS.drops), ...(stored?.drops || {}) };
  return s;
}

const str = (v, max, name, min = 0) => {
  const t = String(v ?? "").trim();
  if (t.length < min) throw new HttpError(400, `${name} is too short.`);
  if (t.length > max) throw new HttpError(400, `${name} is too long.`);
  return t;
};
const int = (v, lo, hi, name) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new HttpError(400, `${name} must be a whole number from ${lo} to ${hi}.`);
  return n;
};
const HEX = /^#[0-9a-fA-F]{6}$/;
const hex = (v, name) => {
  if (!HEX.test(String(v))) throw new HttpError(400, `${name} must be a colour like #1A2B3C.`);
  return String(v).toUpperCase();
};
export const slug = (v) =>
  String(v || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/* checks a full settings object from the admin board and returns a clean copy */
export function cleanSettings(input) {
  const s = withDefaults(input);
  const out = {};
  out.open = !!s.open;
  out.closedNote = str(s.closedNote, 200, "The closed message");

  const wa = String(s.whatsapp || "").replace(/\D/g, "");
  if (wa && (wa.length < 10 || wa.length > 15)) throw new HttpError(400, "The WhatsApp number should be in international format, e.g. 2348012345678.");
  out.whatsapp = wa.startsWith("0") ? "234" + wa.slice(1) : wa;

  out.garments = {};
  for (const id of GARMENT_IDS) {
    const g = s.garments[id];
    out.garments[id] = {
      label: str(g.label, 30, "Garment name", 1),
      plural: str(g.plural, 30, "Garment plural", 1),
      price: int(g.price, 0, 10_000_000, `${g.label} price`),
      live: !!g.live,
    };
  }
  if (!GARMENT_IDS.some((id) => out.garments[id].live)) throw new HttpError(400, "Keep at least one garment on sale.");

  if (!Array.isArray(s.colours) || !s.colours.length) throw new HttpError(400, "Add at least one colour.");
  const seen = new Set();
  out.colours = s.colours.slice(0, 24).map((c) => {
    const name = str(c.name, 30, "Colour name", 1);
    const id = slug(c.id || name);
    if (!id || seen.has(id)) throw new HttpError(400, `Two colours share the name "${name}".`);
    seen.add(id);
    return {
      id,
      name,
      hex: hex(c.hex, `${name}'s colour`),
      ink: {
        text: hex(c.ink?.text, `${name}'s print colour`),
        accent: hex(c.ink?.accent, `${name}'s accent colour`),
        hi: hex(c.ink?.hi, `${name}'s highlight colour`),
      },
      live: !!c.live,
    };
  });
  if (!out.colours.some((c) => c.live)) throw new HttpError(400, "Keep at least one colour on sale.");

  if (!Array.isArray(s.sizes) || !s.sizes.length) throw new HttpError(400, "Add at least one size.");
  const seenSize = new Set();
  out.sizes = s.sizes.slice(0, 12).map((z) => {
    const id = str(z.id, 6, "Size", 1).toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!id || seenSize.has(id)) throw new HttpError(400, `The size "${z.id}" is listed twice.`);
    seenSize.add(id);
    return { id, live: !!z.live };
  });
  if (!out.sizes.some((z) => z.live)) throw new HttpError(400, "Keep at least one size on sale.");

  if (!Array.isArray(s.delivery) || !s.delivery.length) throw new HttpError(400, "Add at least one delivery area.");
  const seenState = new Set();
  out.delivery = s.delivery.slice(0, 40).map((d) => {
    const state = str(d.state, 40, "Delivery area", 2);
    if (seenState.has(state.toLowerCase())) throw new HttpError(400, `"${state}" is listed twice in delivery.`);
    seenState.add(state.toLowerCase());
    return { state, fee: int(d.fee, 0, 1_000_000, `Delivery fee for ${state}`) };
  });

  out.maxQty = int(s.maxQty, 1, 500, "Most of one item per order");
  out.holdHours = {
    paystack: int(s.holdHours.paystack, 1, 72, "Hours to hold a Paystack order"),
    whatsapp: int(s.holdHours.whatsapp, 1, 720, "Hours to hold a WhatsApp order"),
  };
  out.drops = {
    note: str(s.drops.note, 400, "Drops message"),
    day: int(s.drops.day, 0, 6, "Drop day"),
    hour: int(s.drops.hour, 0, 23, "Drop hour"),
    items: (Array.isArray(s.drops.items) ? s.drops.items : []).slice(0, 8).map((d) => ({
      title: str(d.title, 60, "Drop name", 1),
      sub: str(d.sub, 80, "Drop details"),
    })),
  };
  out.policies = str(s.policies, 20_000, "Policies");
  return out;
}
