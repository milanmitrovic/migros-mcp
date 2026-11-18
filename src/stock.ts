/**
 * Store stock. One request answers for one product at up to 10 stores: the
 * availability address takes a comma-separated list of costCenterIds and
 * refuses 11 ("size should be between 1 and 10", checked live on
 * 18.11.2026). Several products in one request answer 400, so it stays one
 * product per request.
 */

/** Stores get_stock takes in one tool call. */
export const MAX_STORES_PER_CALL = 50;
/** Stores Migros takes in one availability request. */
export const MAX_STORES_PER_REQUEST = 10;

/** Store ids in groups Migros accepts in one request. */
export function storeChunks(storeIds: string[], size = MAX_STORES_PER_REQUEST): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < storeIds.length; i += size) chunks.push(storeIds.slice(i, i + size));
  return chunks;
}

export interface StoreStock {
  storeId: string;
  /** null: the store has no stock figure for the product (not sold there, or no data). */
  stock: number | null;
}

/** Store ids to ask for: storeIds, plus storeId if given, without duplicates, in order. */
export function storeIdsToCheck(storeId?: string, storeIds?: string[]): string[] {
  const all = [...(storeId ? [storeId] : []), ...(storeIds ?? [])].map((s) => String(s).trim()).filter(Boolean);
  return [...new Set(all)];
}

const STOCK_NOTE = "Stock is updated once a day and is approximate.";

/**
 * The get_stock answer. For a single storeId (multi false) it is the answer
 * get_stock always gave; with storeIds (multi true) it lists every store.
 */
export function stockAnswer(productId: string, stores: StoreStock[], multi: boolean): string {
  if (!multi) {
    const storeId = stores[0]?.storeId;
    const stock = stores[0]?.stock ?? null;
    if (stock === null) {
      return JSON.stringify({
        productId,
        storeId,
        inStock: false,
        message: "Product not available at this store or stock data unavailable.",
      });
    }
    return JSON.stringify({ productId, storeId, inStock: stock > 0, stock, note: STOCK_NOTE });
  }

  return JSON.stringify(
    {
      productId,
      stores: stores.map((s) => ({ storeId: s.storeId, inStock: s.stock !== null && s.stock > 0, stock: s.stock })),
      note: STOCK_NOTE + " stock null: no stock figure at that store (not sold there, or no data).",
    },
    null,
    2
  );
}

/** One entry per requested store, in the requested order, from the availabilities answer. */
export function stockByStore(storeIds: string[], availabilities: unknown): StoreStock[] {
  const byId = new Map<string, number>();
  if (Array.isArray(availabilities)) {
    for (const a of availabilities as Array<{ id?: unknown; stock?: unknown }>) {
      if ((typeof a?.id === "string" || typeof a?.id === "number") && typeof a.stock === "number") {
        byId.set(String(a.id), a.stock);
      }
    }
  }
  return storeIds.map((storeId) => ({ storeId, stock: byId.get(storeId) ?? null }));
}
