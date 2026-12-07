/**
 * Unit tests for list_category_products: the category search and the
 * product cards that name its uids. No network: the HTTP layer is replaced
 * by a fake.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { HttpResponse, Post } from "../src/http.js";
import {
  catalogProduct,
  catalogProducts,
  categoryPageFromResponse,
  categorySearchBody,
  categorySearchPath,
  checkCategoryId,
  checkRegion,
  fetchCategoryPage,
  getStoreCards,
  resolveImageUrl,
  storeCardsBody,
} from "../src/catalog.js";

function fakePost(reply: HttpResponse) {
  const calls: Array<{ url: string; body: any; headers: Record<string, string> }> = [];
  const post: Post = async (url, body, headers) => {
    calls.push({ url, body, headers });
    return reply;
  };
  return { post, calls };
}

// Shaped like the category search answer for "Teigwaren" (18.11.2026), cut down.
const categoryAnswer = {
  categories: [{ id: 7495426, name: "Hartweizenteigwaren", slug: "hartweizenteigwaren" }],
  filters: [],
  items: [
    { id: 100005566, type: "PRODUCT" },
    { id: 100005135, type: "PRODUCT" },
    { id: 4711, type: "BANNER" },
  ],
  numberOfProducts: 175,
  offset: 100,
  productIds: [100005566, 100005135],
};

// Shaped like an in-store product card (18.11.2026), cut down.
const hoernliCard = {
  brand: "M-Classic",
  gtins: ["7613312513705", "7616700018738"],
  migrosId: "104055200000",
  migrosOnlineId: "54180",
  name: "Hörnli",
  offer: {
    channel: { offerType: "OFFLINE", region: "national" },
    price: { advertisedDisplayValue: "1.75", advertisedValue: 1.75, unitPrice: { unit: "100g", value: 0.35 } },
    quantity: "500g",
  },
  productAvailability: "ONLINE_AND_INSTORE",
  productUrls: "https://www.migros.ch/de/product/104055200000",
  uid: 100005566,
  versioning: "gross",
};

describe("category search request", () => {
  it("uses the website's category search address", () => {
    assert.equal(categorySearchPath("7494976"), "/product-display/public/web/v1/products/category/7494976/search");
    assert.equal(categorySearchPath(" 7494976 "), "/product-display/public/web/v1/products/category/7494976/search");
  });

  it("refuses an id that is not a number, before any request", () => {
    assert.throws(() => checkCategoryId("pasta"), /Invalid categoryId/);
    assert.throws(() => checkCategoryId("1/../2"), /Invalid categoryId/);
    assert.throws(() => checkCategoryId(""), /Invalid categoryId/);
  });

  it("sends the website's body with paging and without sponsored products", () => {
    assert.deepEqual(categorySearchBody("fr", 200, 50), {
      regionId: "national",
      language: "fr",
      sortFields: [],
      sortOrder: "asc",
      from: 200,
      limit: 50,
      filters: {},
      searchAlgorithm: "DEFAULT",
      enabledSponsoredProducts: false,
    });
    assert.equal(categorySearchBody("de", 0, 100, "GMZH").regionId, "gmzh");
    assert.throws(() => checkRegion("bad region!"), /Invalid region/);
  });
});

describe("category search answer", () => {
  it("reads the total and the product uids, skipping non-products", () => {
    assert.deepEqual(categoryPageFromResponse(categoryAnswer), {
      total: 175,
      uids: ["100005566", "100005135"],
    });
  });

  it("falls back to productIds without items", () => {
    assert.deepEqual(categoryPageFromResponse({ numberOfProducts: 3, productIds: [1, "2", null] }), {
      total: 3,
      uids: ["1", "2"],
    });
  });

  it("copes with an empty or odd answer", () => {
    assert.deepEqual(categoryPageFromResponse(null), { total: 0, uids: [] });
    assert.deepEqual(categoryPageFromResponse({ items: "x" }), { total: 0, uids: [] });
  });

  it("posts to the category address with the guest token and language", async () => {
    const { post, calls } = fakePost({ status: 200, data: categoryAnswer });
    const page = await fetchCategoryPage("7494976", { from: 100, limit: 100, language: "de" }, "tok", post);
    assert.equal(page.total, 175);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://www.migros.ch/product-display/public/web/v1/products/category/7494976/search");
    assert.equal(calls[0].body.from, 100);
    assert.equal(calls[0].body.limit, 100);
    assert.equal(calls[0].headers.leshopch, "tok");
    assert.equal(calls[0].headers["migros-language"], "de");
  });

  it("throws on a non-2xx answer", async () => {
    const { post } = fakePost({ status: 400, data: {} });
    await assert.rejects(
      fetchCategoryPage("7494976", { from: 0, limit: 100, language: "de" }, "tok", post),
      /category\/7494976\/search -> 400/
    );
  });
});

describe("in-store product cards", () => {
  it("asks for national or regional in-store cards by numeric uid", () => {
    const body = storeCardsBody(["100005566", "100005135"], new Date("2026-11-18T10:00:00Z"));
    assert.deepEqual(body, {
      offerFilter: { storeType: "OFFLINE", region: "national", ongoingOfferDate: "2026-11-18T00:00:00" },
      productFilter: { uids: [100005566, 100005135] },
    });
    const regional = storeCardsBody(["100005566"], new Date("2026-11-18T10:00:00Z"), "gmzh");
    assert.equal((regional.offerFilter as { region: string }).region, "gmzh");
  });

  it("makes no request without numeric uids", async () => {
    const { post, calls } = fakePost({ status: 200, data: [] });
    assert.deepEqual(await getStoreCards(["abc"], "tok", "de", post), []);
    assert.equal(calls.length, 0);
  });

  it("returns the cards, or [] for an answer that is not a list", async () => {
    const ok = fakePost({ status: 200, data: [hoernliCard] });
    assert.deepEqual(await getStoreCards(["100005566"], "tok", "de", ok.post), [hoernliCard]);
    assert.equal(ok.calls[0].url, "https://www.migros.ch/product-display/public/v4/product-cards");
    const odd = fakePost({ status: 200, data: { error: 1 } });
    assert.deepEqual(await getStoreCards(["100005566"], "tok", "de", odd.post), []);
  });
});

describe("catalogue products", () => {
  it("keeps the fields a catalogue copy needs", () => {
    assert.deepEqual(catalogProduct("100005566", hoernliCard), {
      uid: "100005566",
      migrosId: "104055200000",
      migrosOnlineId: "54180",
      name: "Hörnli",
      brand: "M-Classic",
      versioning: "gross",
      quantity: "500g",
      price: 1.75,
      gtins: ["7613312513705", "7616700018738"],
      availability: "ONLINE_AND_INSTORE",
      url: "https://www.migros.ch/de/product/104055200000",
    });
  });

  it("leaves out what a card doesn't have, such as a price or a migrosId", () => {
    const partner = { uid: 100040201, migrosOnlineId: "222716", name: "Penne Rigate", offer: {} };
    assert.deepEqual(catalogProduct("100040201", partner), {
      uid: "100040201",
      migrosOnlineId: "222716",
      name: "Penne Rigate",
    });
  });

  it("extracts promoPrice and resolves Rokka {stack} image URLs", () => {
    const promoCard = {
      uid: 100231391,
      migrosId: "263580308800",
      name: "Zitronen",
      images: [
        { cdn: "rokka", url: "https://image.migros.ch/d/{stack}/o-af-1-t.clr-fff/abc/bio-zitronen.jpg" },
      ],
      offer: {
        price: { advertisedValue: 3.7 },
        promotionPrice: { advertisedValue: 2.95 },
        quantity: "1kg",
      },
      productAvailability: "INSTORE_ONLY",
      productUrls: "https://www.migros.ch/de/product/263580308800",
    };
    assert.deepEqual(catalogProduct("100231391", promoCard), {
      uid: "100231391",
      migrosId: "263580308800",
      name: "Zitronen",
      quantity: "1kg",
      price: 3.7,
      promoPrice: 2.95,
      availability: "INSTORE_ONLY",
      url: "https://www.migros.ch/de/product/263580308800",
      imageUrl: "https://image.migros.ch/d/mo-boxed/v-w-400-h-400/o-af-1-t.clr-fff/abc/bio-zitronen.jpg",
    });
    assert.equal(resolveImageUrl([{ url: "//image.migros.ch/d/{stack}/x.jpg" }]),
      "https://image.migros.ch/d/mo-boxed/v-w-400-h-400/x.jpg");
    assert.equal(resolveImageUrl([]), undefined);
  });

  it("keeps the page order and a bare uid for products without a card", () => {
    const products = catalogProducts(["100005135", "100005566"], [hoernliCard]);
    assert.deepEqual(products.map((p) => p.uid), ["100005135", "100005566"]);
    assert.deepEqual(products[0], { uid: "100005135" });
    assert.equal(products[1].migrosId, "104055200000");
  });
});
