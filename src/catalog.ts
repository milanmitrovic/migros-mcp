import { defaultPost, migrosHeaders, postMigros, type Post } from "./http.js";

/**
 * Listing a category's products page by page, for keeping a copy of the
 * catalogue. The website's category pages use their own search address: the
 * general search (/v2/products/search) refuses a request without a query
 * ("Forcing empty response ... empty query, category, and filters").
 *
 * Checked live on 18.11.2026: the category search pages with `from` and
 * `limit`, answers `numberOfProducts` (the total for the category and all
 * its subcategories) and the page's uids. It lists the in-store catalogue,
 * so online-only "Partner" products are not in it. The product cards then
 * give each uid its name and migrosId, up to 200 uids per call (the
 * website's own chunk size).
 */

const CARDS_PATH = "/product-display/public/v4/product-cards";

export const MAX_CATEGORY_PAGE = 100;

/** Migros category ids are numbers, e.g. 7494735 (from get_categories). */
export function checkCategoryId(categoryId: string): string {
  const id = String(categoryId).trim();
  if (!/^\d{1,12}$/.test(id)) throw new Error(`Invalid categoryId "${categoryId}": expected a numeric id from get_categories`);
  return id;
}

export function categorySearchPath(categoryId: string): string {
  return `/product-display/public/web/v1/products/category/${checkCategoryId(categoryId)}/search`;
}

/** Same body the website sends for a category page, without sponsored products. */
export function categorySearchBody(language: string, from: number, limit: number): Record<string, unknown> {
  return {
    regionId: "national",
    language,
    sortFields: [],
    sortOrder: "asc",
    from,
    limit,
    filters: {},
    searchAlgorithm: "DEFAULT",
    enabledSponsoredProducts: false,
  };
}

export interface CategoryPage {
  total: number;
  uids: string[];
}

/** Total and uids (in the order given) from a category search answer. */
export function categoryPageFromResponse(data: unknown): CategoryPage {
  const d = (data ?? {}) as { numberOfProducts?: unknown; items?: unknown; productIds?: unknown };
  let uids: string[] = [];
  if (Array.isArray(d.items)) {
    uids = (d.items as Array<{ id?: unknown; type?: unknown }>)
      .filter((i) => i?.type === "PRODUCT" && (typeof i.id === "number" || typeof i.id === "string"))
      .map((i) => String(i.id));
  } else if (Array.isArray(d.productIds)) {
    uids = (d.productIds as unknown[])
      .filter((id) => typeof id === "number" || typeof id === "string")
      .map((id) => String(id));
  }
  const total = typeof d.numberOfProducts === "number" ? d.numberOfProducts : uids.length;
  return { total, uids };
}

/** One page of a category. Throws on a non-2xx answer. */
export async function fetchCategoryPage(
  categoryId: string,
  opts: { from: number; limit: number; language: string },
  token: string,
  post: Post = defaultPost
): Promise<CategoryPage> {
  const data = await postMigros(
    post,
    categorySearchPath(categoryId),
    categorySearchBody(opts.language, opts.from, opts.limit),
    migrosHeaders(token, opts.language)
  );
  return categoryPageFromResponse(data);
}

/** Product cards body for the in-store catalogue (national prices). */
export function storeCardsBody(uids: string[], today: Date = new Date()): Record<string, unknown> {
  return {
    offerFilter: {
      storeType: "OFFLINE",
      region: "national",
      ongoingOfferDate: today.toISOString().split("T")[0] + "T00:00:00",
    },
    productFilter: { uids: uids.map((id) => Number(id)) },
  };
}

/** In-store product cards (name, brand, migrosId, price). Throws on a non-2xx answer. */
export async function getStoreCards(
  uids: string[],
  token: string,
  language: string,
  post: Post = defaultPost
): Promise<unknown[]> {
  const numeric = uids.filter((id) => /^\d+$/.test(id));
  if (numeric.length === 0) return [];
  const data = await postMigros(post, CARDS_PATH, storeCardsBody(numeric), migrosHeaders(token, language));
  return Array.isArray(data) ? data : [];
}

export interface CatalogProduct {
  uid: string;
  migrosId?: string;
  migrosOnlineId?: string;
  name?: string;
  brand?: string;
  versioning?: string;
  quantity?: string;
  price?: number;
  gtins?: string[];
  availability?: string;
  url?: string;
}

function str(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim() !== "") return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

/** The few fields a catalogue copy needs, from one product card. */
export function catalogProduct(uid: string, card: Record<string, unknown> | undefined): CatalogProduct {
  const out: CatalogProduct = { uid };
  if (!card) return out;
  const offer = card.offer as { price?: { advertisedValue?: unknown }; quantity?: unknown } | undefined;
  const brand = card.brand ?? (card.productInformation as any)?.mainInformation?.brand?.name;
  const fields: Partial<CatalogProduct> = {
    migrosId: str(card.migrosId),
    migrosOnlineId: str(card.migrosOnlineId),
    name: str(card.name) ?? str(card.title),
    brand: str(brand),
    versioning: str(card.versioning),
    quantity: str(offer?.quantity),
    availability: str(card.productAvailability),
    url: str(card.productUrls),
  };
  const price = offer?.price?.advertisedValue;
  if (typeof price === "number" && Number.isFinite(price)) fields.price = price;
  if (Array.isArray(card.gtins)) {
    const gtins = (card.gtins as unknown[]).map(str).filter((g): g is string => g !== undefined);
    if (gtins.length > 0) fields.gtins = gtins;
  }
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) (out as unknown as Record<string, unknown>)[k] = v;
  return out;
}

/** Products in page order; a uid without a card keeps only its uid. */
export function catalogProducts(uids: string[], cards: unknown[]): CatalogProduct[] {
  const byUid = new Map<string, Record<string, unknown>>();
  for (const c of cards) {
    const card = c as Record<string, unknown> | null;
    if (card && card.uid !== undefined && card.uid !== null) byUid.set(String(card.uid), card);
  }
  return uids.map((uid) => catalogProduct(uid, byUid.get(uid)));
}
