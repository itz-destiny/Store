/* Postgres access. On Vercel, add a Postgres database (Storage → Neon) and it sets
   DATABASE_URL for you. Tables are created on the first request, no setup step. */
import pg from "pg";
import { HttpError } from "./http.js";
import { DEFAULT_SETTINGS, withDefaults } from "./settings.js";

let pool;
function getPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new HttpError(503, "The shop's database isn't connected yet.");
    pool = new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
    pool.on("error", (e) => console.error("postgres pool", e));
  }
  return pool;
}

export const BUILTIN_DESIGNS = [
  { id: "spinazola", name: "Spinazola", note: "The skill that broke the timeline", trending: true },
  { id: "spin-names", name: "Spin Names", note: "Every spin, every nation" },
  { id: "pedri", name: "Life na Pedri", note: "Pedri by Pedri, step by step" },
  { id: "stoppage", name: "90+4' Scenes", note: "The last-minute winner" },
  { id: "cooked", name: "Cooked", note: "Full time, 0-5" },
];

const SCHEMA = `
create table if not exists settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists designs (
  id text primary key,
  name text not null,
  note text not null default '',
  kind text not null default 'image',
  image_url text,
  live boolean not null default true,
  trending boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists stock (
  garment text not null,
  colour text not null,
  size text not null,
  qty integer,
  primary key (garment, colour, size)
);
create sequence if not exists order_seq start 1041;
create table if not exists orders (
  id text primary key,
  created_at timestamptz not null default now(),
  customer jsonb not null,
  items jsonb not null,
  subtotal integer not null,
  delivery integer not null,
  total integer not null,
  via text not null,
  payment text not null default 'pending',
  status text not null default 'new',
  paystack_ref text unique,
  paid_at timestamptz,
  stock_held boolean not null default false,
  note text not null default '',
  updated_at timestamptz not null default now()
);
create index if not exists orders_created on orders (created_at desc);
create index if not exists orders_open on orders (payment, status);
create table if not exists hits (
  k text not null,
  at timestamptz not null default now()
);
create index if not exists hits_k_at on hits (k, at);
`;

async function migrate() {
  const c = await getPool().connect();
  try {
    await c.query("select pg_advisory_lock(726243)");
    await c.query(SCHEMA);
    await c.query("insert into settings (key, value) values ('shop', $1) on conflict (key) do nothing", [DEFAULT_SETTINGS]);
    const { rows } = await c.query("select count(*)::int n from designs");
    if (rows[0].n === 0) {
      let sort = 0;
      for (const d of BUILTIN_DESIGNS)
        await c.query(
          "insert into designs (id, name, note, kind, trending, sort) values ($1,$2,$3,'builtin',$4,$5) on conflict (id) do nothing",
          [d.id, d.name, d.note, !!d.trending, sort++]
        );
    }
  } finally {
    await c.query("select pg_advisory_unlock(726243)").catch(() => {});
    c.release();
  }
}

let ready;
export function ensureReady() {
  return (ready ||= migrate().catch((e) => {
    ready = null;
    throw e;
  }));
}

export async function query(text, params) {
  await ensureReady();
  return getPool().query(text, params);
}

export async function transaction(fn) {
  await ensureReady();
  const c = await getPool().connect();
  try {
    await c.query("begin");
    const out = await fn(c);
    await c.query("commit");
    return out;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function getSettings(client) {
  const { rows } = await (client || { query }).query("select value from settings where key = 'shop'");
  return withDefaults(rows[0]?.value);
}

export async function saveSettings(value) {
  await query(
    "insert into settings (key, value, updated_at) values ('shop', $1, now()) on conflict (key) do update set value = $1, updated_at = now()",
    [value]
  );
}

/* simple fixed-window limiter backed by the database, so it works across function instances */
export async function limit(key, max, minutes) {
  const { rows } = await query("select count(*)::int n from hits where k = $1 and at > now() - make_interval(mins => $2)", [key, minutes]);
  if (rows[0].n >= max) throw new HttpError(429, "Too many tries. Please wait a few minutes and try again.");
  await query("insert into hits (k) values ($1)", [key]);
  if (Math.random() < 0.05) await query("delete from hits where at < now() - interval '1 day'");
}

export async function clearLimit(key) {
  await query("delete from hits where k = $1", [key]);
}
