/* GET /api/catalog: everything the shop needs to show what's on sale */
import { route, json } from "./_lib/http.js";
import { loadCatalog, cleanupStale } from "./_lib/shop.js";

export const GET = route(async () => {
  cleanupStale().catch((e) => console.error("cleanup", e));
  const catalog = await loadCatalog();
  return json(catalog, 200, { "cache-control": "public, max-age=0, s-maxage=10, stale-while-revalidate=30" });
});
