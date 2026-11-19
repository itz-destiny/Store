/* Savage catalog: designs, garments, shirt colours and order storage.
   Shared by the shop (index.html) and the admin board (admin.html). */

const BRAND = {
  red: "#9E1B14",
  mustard: "#F2C14E",
  whatsapp: "", // client's WhatsApp number in international format, e.g. "2348012345678"
};

const GARMENTS = {
  shirt:   {label: "Shirt",   plural: "Shirts",   price: 18000, shape: "tee",   front: "assets/model/tee-front.jpg",   turn: "assets/model/tee-turn.jpg"},
  sweater: {label: "Sweater", plural: "Sweaters", price: 28000, shape: "sweat", front: "assets/model/sweat-front.jpg", turn: "assets/model/sweat-turn.jpg"},
};

// ink: text = main print colour, accent = silhouettes, hi = scoreboard / highlight
const COLOURS = [
  {id: "black",   name: "Black",   hex: "#151414", ink: {text: "#ffffff", accent: "#B11E16", hi: "#F2C14E"}},
  {id: "mustard", name: "Mustard", hex: "#F4B62C", ink: {text: "#2e2e2e", accent: "#9E1B14", hi: "#9E1B14"}},
  {id: "white",   name: "White",   hex: "#F4F2EE", ink: {text: "#1d1d1d", accent: "#B11E16", hi: "#B11E16"}},
  {id: "red",     name: "Red",     hex: "#8E1B14", ink: {text: "#ffffff", accent: "#F2C14E", hi: "#F2C14E"}},
];

const SIZES = ["S", "M", "L", "XL", "XXL"];

let _uid = 0;
const uid = p => `${p}${++_uid}`;

/* small "savage" box tag used on every design */
function tag(x, y, s = 1) {
  return `<g transform="translate(${x},${y}) scale(${s})"><rect width="44" height="16" fill="${BRAND.red}"/>
  <text x="22" y="11.6" text-anchor="middle" font-family="'Pixelify Sans',monospace" font-weight="700" font-size="10.5" fill="${BRAND.mustard}">savage</text></g>`;
}

/* dribbling player silhouette, drawn in a 100x105 box */
function player(fill, x, y, s) {
  return `<g transform="translate(${x},${y}) scale(${s})" fill="${fill}">
  <circle cx="53" cy="12" r="9"/>
  <path d="M45 22c9-2 16 0 19 7l3 22c-6 4-15 5-24 3l-2-15c-1-7 0-12 4-17z"/>
  <path d="M46 27l-12 13-5 13 6 1 6-11 9-8z"/>
  <path d="M61 29l10 12 4 9-5 2-6-8-6-6z"/>
  <path d="M41 50h26l2 13-12 3-4-6-7 8-8-4z"/>
  <path d="M43 62L33 79 21 91l-4 6 9 1 12-11 12-17z"/>
  <path d="M57 61l14 12-3 18 6 6-8 2-6-8 2-14-10-7z"/>
  <circle cx="81" cy="96" r="7.5"/></g>`;
}

/* circular flags for the Spin Names design */
function flag(code, cx, cy, r, ring) {
  const id = uid("f");
  const x = cx - r, y = cy - r, d = r * 2;
  const h = (c, i, n) => `<rect x="${x}" y="${y + d * i / n}" width="${d}" height="${d / n + .5}" fill="${c}"/>`;
  const v = (c, i, n) => `<rect x="${x + d * i / n}" y="${y}" width="${d / n + .5}" height="${d}" fill="${c}"/>`;
  const body = {
    br: `<rect x="${x}" y="${y}" width="${d}" height="${d}" fill="#1d9b45"/><path d="M${cx} ${y + 2}L${x + d - 1} ${cy}L${cx} ${y + d - 2}L${x + 1} ${cy}z" fill="#f7d417"/><circle cx="${cx}" cy="${cy}" r="${r * .42}" fill="#243c8c"/>`,
    no: `<rect x="${x}" y="${y}" width="${d}" height="${d}" fill="#c8102e"/><rect x="${x}" y="${cy - r * .3}" width="${d}" height="${r * .6}" fill="#fff"/><rect x="${cx - r * .55}" y="${y}" width="${r * .6}" height="${d}" fill="#fff"/><rect x="${x}" y="${cy - r * .15}" width="${d}" height="${r * .3}" fill="#00205b"/><rect x="${cx - r * .4}" y="${y}" width="${r * .3}" height="${d}" fill="#00205b"/>`,
    ar: h("#74acdf", 0, 3) + h("#fff", 1, 3) + h("#74acdf", 2, 3) + `<circle cx="${cx}" cy="${cy}" r="${r * .22}" fill="#f6b40e"/>`,
    ci: v("#f77f00", 0, 3) + v("#fff", 1, 3) + v("#009e60", 2, 3),
    de: h("#111", 0, 3) + h("#dd0000", 1, 3) + h("#ffce00", 2, 3),
    it: v("#009246", 0, 3) + v("#fff", 1, 3) + v("#ce2b37", 2, 3),
    jp: `<rect x="${x}" y="${y}" width="${d}" height="${d}" fill="#fff"/><circle cx="${cx}" cy="${cy}" r="${r * .45}" fill="#bc002d"/>`,
    gr: [0, 1, 2, 3, 4].map(i => h(i % 2 ? "#fff" : "#0d5eaf", i, 5)).join(""),
    ht: h("#00209f", 0, 2) + h("#d21034", 1, 2),
  }[code];
  return `<clipPath id="${id}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath><g clip-path="url(#${id})">${body}</g>
  <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ring}" stroke-width="2"/>`;
}

/* print artwork, drawn in a 300x340 box */
const DESIGNS = [
  {
    id: "spinazola", name: "Spinazola", note: "The skill that broke the timeline",
    art: ink => {
      const p = uid("arc");
      return `${tag(128, 34)}
      <path id="${p}" d="M30 104 Q150 58 270 104" fill="none"/>
      <text font-family="'Archivo Black',sans-serif" font-size="40" fill="${ink.text}"><textPath href="#${p}" startOffset="50%" text-anchor="middle">SPINAZOLA</textPath></text>
      ${player(ink.accent, 78, 108, 1.42)}`;
    },
  },
  {
    id: "spin-names", name: "Spin Names", note: "Every spin, every nation",
    art: ink => {
      const rows = [["br", "SPINIHO"], ["no", "SPINGAARD"], ["ar", "SPINDONA"], ["ci", "SPINOMANDE"], ["de", "SPINASALA"],
                    ["it", "SPINAZOLA"], ["jp", "SPINGASAKI"], ["gr", "SPINAKULES"], ["ht", "SPIN EBONY"]];
      return rows.map(([c, n], i) => {
        const y = 40 + i * 29;
        return flag(c, 52, y - 7, 9, BRAND.red) +
          `<text x="68" y="${y}" font-family="'Archivo Black',sans-serif" font-size="22" fill="${ink.text}">${n}</text>`;
      }).join("") + tag(128, 304);
    },
  },
  {
    id: "pedri", name: "Life na Pedri", note: "Pedri by Pedri, step by step",
    art: ink => `${tag(128, 40)}
      <g font-family="'Archivo Black',sans-serif" font-size="42" fill="${ink.text}" text-anchor="middle">
      <text x="150" y="112">“Life na</text><text x="150" y="160">Pedri by</text><text x="150" y="208">Pedri”</text></g>
      ${player(ink.accent, 128, 222, .44)}`,
  },
  {
    id: "stoppage", name: "90+4' Scenes", note: "Sample concept: the last-minute winner",
    art: ink => `<rect x="62" y="56" width="176" height="80" rx="6" fill="none" stroke="${ink.hi}" stroke-width="4"/>
      <text x="150" y="114" text-anchor="middle" font-family="'Pixelify Sans',monospace" font-weight="700" font-size="50" fill="${ink.hi}">90+4'</text>
      <text x="150" y="208" text-anchor="middle" font-family="'Archivo Black',sans-serif" font-size="56" fill="${ink.text}">SCENES.</text>
      <text x="150" y="238" text-anchor="middle" font-family="Inter,sans-serif" font-weight="800" font-size="12" letter-spacing="4" fill="${ink.text}" opacity=".85">LAST-MINUTE WINNER</text>
      ${tag(128, 266)}`,
  },
  {
    id: "cooked", name: "Cooked", note: "Sample concept: full time, 0-5",
    art: ink => `<text x="150" y="78" text-anchor="middle" font-family="'Pixelify Sans',monospace" font-weight="700" font-size="18" letter-spacing="3" fill="${ink.hi}">FULL TIME</text>
      <text x="150" y="152" text-anchor="middle" font-family="'Pixelify Sans',monospace" font-weight="700" font-size="72" fill="${ink.text}">0-5</text>
      <text x="150" y="226" text-anchor="middle" font-family="'Archivo Black',sans-serif" font-size="58" fill="${ink.accent}">COOKED.</text>
      ${tag(128, 254)}`,
  },
];

const designById = id => DESIGNS.find(d => d.id === id);
const colourById = id => COLOURS.find(c => c.id === id);

function artSVG(designId, colourId, attrs = "") {
  const d = designById(designId), c = colourById(colourId);
  return `<svg viewBox="0 0 300 340" ${attrs} xmlns="http://www.w3.org/2000/svg">${d ? d.art(c.ink) : ""}</svg>`;
}

/* back print, jersey style: design name across the shoulders, drop number below */
function backSVG(designId, colourId, attrs = "") {
  const d = designById(designId), ink = colourById(colourId).ink, name = d.name.toUpperCase();
  return `<svg viewBox="0 0 300 340" ${attrs} xmlns="http://www.w3.org/2000/svg">${tag(128, 6)}
  <text x="150" y="86" text-anchor="middle" font-family="'Archivo Black',sans-serif" font-size="36" fill="${ink.text}" textLength="${Math.min(250, name.length * 25)}" lengthAdjust="spacingAndGlyphs">${name}</text>
  <text x="150" y="206" text-anchor="middle" font-family="'Pixelify Sans',monospace" font-weight="700" font-size="116" fill="${ink.hi}">26</text>
  <text x="150" y="240" text-anchor="middle" font-family="Inter,sans-serif" font-weight="800" font-size="12" letter-spacing="4" fill="${ink.text}" opacity=".8">WEAR THE MOMENT</text></svg>`;
}

/* flat garment mockup with the design on the chest, 400x440 box */
const SHAPES = {
  tee: {
    body: "M142 34Q200 64 258 34L338 64 394 142 332 176 312 152 312 418Q200 432 88 418L88 152 68 176 6 142 62 64Z",
    trim: "M142 34Q200 64 258 34L264 40Q200 76 136 40Z",
    print: [122, 96, 156, 177],
  },
  sweat: {
    body: "M142 34Q200 64 258 34L326 58Q356 70 366 120L392 376 346 388 320 206 316 410Q200 424 84 410L80 206 54 388 8 376 34 120Q44 70 74 58Z",
    trim: "M142 34Q200 64 258 34L264 42Q200 78 136 42ZM84 392Q200 406 316 392L316 410Q200 424 84 410ZM346 370L392 358 394 376 348 388ZM54 370L8 358 6 376 52 388Z",
    print: [122, 104, 156, 177],
  },
};

function shirtSVG(garmentId, colourId, designId, attrs = "") {
  const s = SHAPES[GARMENTS[garmentId].shape], c = colourById(colourId), g = uid("sh");
  const [px, py, pw, ph] = s.print;
  const art = designId ? `<svg x="${px}" y="${py}" width="${pw}" height="${ph}" viewBox="0 0 300 340">${designById(designId).art(c.ink)}</svg>` : "";
  return `<svg viewBox="0 0 400 440" ${attrs} xmlns="http://www.w3.org/2000/svg">
  <defs><linearGradient id="${g}" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/>
  </linearGradient></defs>
  <path d="${s.body}" fill="${c.hex}"/>
  <path d="${s.trim}" fill="#000" opacity=".14"/>
  ${art}
  <path d="${s.body}" fill="url(#${g})"/>
  </svg>`;
}

const naira = n => "₦" + n.toLocaleString("en-NG");

/* orders, kept in this browser so the admin demo can see shop orders */
const Store = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
  },
  orders() { return this.get("savage.orders", []); },
  saveOrders(list) { this.set("savage.orders", list); },
  nextId() {
    const n = this.get("savage.seq", 1040) + 1;
    this.set("savage.seq", n);
    return "SVG-" + n;
  },
};

const STATUSES = ["new", "printing", "ready", "delivered"];
const STATUS_LABEL = {new: "New", printing: "Printing", ready: "Ready", delivered: "Delivered"};
