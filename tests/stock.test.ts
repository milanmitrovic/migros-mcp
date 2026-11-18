/**
 * Unit tests for get_stock at one or several stores. No network.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { GetStockSchema } from "../src/schemas.js";
import { stockAnswer, stockByStore, storeChunks, storeIdsToCheck } from "../src/stock.js";

// Shaped like the availability answer for three stores (18.11.2026).
const availabilities = [
  { id: "0150010", stock: 6 },
  { id: "0150327", stock: 18 },
  { id: "0150361", stock: 0 },
];

describe("stores to check", () => {
  it("takes storeId, storeIds or both, without duplicates, in order", () => {
    assert.deepEqual(storeIdsToCheck("0150327"), ["0150327"]);
    assert.deepEqual(storeIdsToCheck(undefined, ["0150361", "0150010"]), ["0150361", "0150010"]);
    assert.deepEqual(storeIdsToCheck("0150327", ["0150010", "0150327", " "]), ["0150327", "0150010"]);
    assert.deepEqual(storeIdsToCheck(), []);
  });

  it("accepts the old single-store input and the new list in the tool schema", () => {
    assert.ok(GetStockSchema.safeParse({ productId: "1", storeId: "0150327" }).success);
    assert.ok(GetStockSchema.safeParse({ productId: "1", storeIds: ["0150327", "0150010"] }).success);
    assert.ok(!GetStockSchema.safeParse({ productId: "1", storeIds: [] }).success);
    assert.ok(!GetStockSchema.safeParse({ productId: "1", storeIds: Array(51).fill("1") }).success);
  });
});

describe("requests to Migros", () => {
  it("asks for at most 10 stores per request, as Migros refuses 11", () => {
    const ids = Array.from({ length: 23 }, (_, i) => String(i));
    const chunks = storeChunks(ids);
    assert.deepEqual(chunks.map((c) => c.length), [10, 10, 3]);
    assert.deepEqual(chunks.flat(), ids);
    assert.deepEqual(storeChunks(["a"]), [["a"]]);
    assert.deepEqual(storeChunks([]), []);
  });
});

describe("stock by store", () => {
  it("answers each requested store in the requested order, null where Migros has no figure", () => {
    assert.deepEqual(stockByStore(["0150327", "9999999", "0150361"], availabilities), [
      { storeId: "0150327", stock: 18 },
      { storeId: "9999999", stock: null },
      { storeId: "0150361", stock: 0 },
    ]);
  });

  it("copes with a missing or odd answer", () => {
    assert.deepEqual(stockByStore(["1"], undefined), [{ storeId: "1", stock: null }]);
    assert.deepEqual(stockByStore(["1"], [{ id: "1", stock: "5" }, null]), [{ storeId: "1", stock: null }]);
  });
});

describe("get_stock answer", () => {
  it("keeps the single-store answer as it was", () => {
    assert.deepEqual(JSON.parse(stockAnswer("100005566", [{ storeId: "0150327", stock: 18 }], false)), {
      productId: "100005566",
      storeId: "0150327",
      inStock: true,
      stock: 18,
      note: "Stock is updated once a day and is approximate.",
    });
    assert.deepEqual(JSON.parse(stockAnswer("100005566", [{ storeId: "0150327", stock: null }], false)), {
      productId: "100005566",
      storeId: "0150327",
      inStock: false,
      message: "Product not available at this store or stock data unavailable.",
    });
  });

  it("lists every store for storeIds", () => {
    const answer = JSON.parse(
      stockAnswer(
        "100005566",
        [
          { storeId: "0150327", stock: 18 },
          { storeId: "0150361", stock: 0 },
          { storeId: "9999999", stock: null },
        ],
        true
      )
    );
    assert.equal(answer.productId, "100005566");
    assert.deepEqual(answer.stores, [
      { storeId: "0150327", inStock: true, stock: 18 },
      { storeId: "0150361", inStock: false, stock: 0 },
      { storeId: "9999999", inStock: false, stock: null },
    ]);
    assert.match(answer.note, /once a day/);
  });
});
