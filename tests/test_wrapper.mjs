import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  ACTOR_URL,
  TOOLS,
  buildSearchPayload,
  buildDirectUrlsPayload,
  buildApifyUrl,
  filterAndRankListings,
  summarizeMarket,
  handleRpcMessage,
} from "../src/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sampleListings = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "examples", "live-sample-listings.json"), "utf8")
);

test("initialize and tools/list return four read-only tools", async () => {
  const init = await handleRpcMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
  });
  assert.equal(init.result.serverInfo.name, "apify-rent-com-scraper-mcp");

  const list = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  assert.equal(list.result.tools.length, 4);
  for (const tool of TOOLS) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
  }
});

test("payload validation enforces Rent.com bounds and direct_urls checks", () => {
  const payload = buildSearchPayload({
    location: "Austin, TX",
    propertyType: "apartments",
    minPrice: 1200,
    maxPrice: 3000,
    minBeds: 1,
    maxBeds: 2,
    petsAllowed: "pet-friendly",
    minSqft: 650,
    maxListings: 25,
  });
  assert.equal(payload.mode, "search");
  assert.equal(payload.location, "Austin, TX");
  assert.equal(payload.petsAllowed, "pet-friendly");
  assert.equal(payload.minSqft, 650);
  assert.equal(payload.maxListings, 25);

  const direct = buildDirectUrlsPayload({
    listingUrls: ["https://www.rent.com/apartment/555-ofarrell-street-san-francisco-ca-lc6830231"],
  });
  assert.equal(direct.mode, "direct_urls");
  assert.equal(direct.listingUrls.length, 1);

  assert.throws(() => buildSearchPayload({ minPrice: 4000, maxPrice: 2000 }), /minPrice/);
  assert.throws(() => buildSearchPayload({ propertyType: "invalid" }), /propertyType/);
  assert.throws(() => buildSearchPayload({ petsAllowed: "birds" }), /petsAllowed/);
  assert.throws(() => buildDirectUrlsPayload({ listingUrls: ["https://example.com/foo"] }), /Invalid Rent\.com URL/);
  assert.match(buildApifyUrl(0.35), /maxTotalChargeUsd=0\.35/);
});

test("filterAndRankListings and summarizeMarket work on live sample output", () => {
  assert.equal(sampleListings.length, 3);
  const top = filterAndRankListings(sampleListings, { minValueScore: 60, requirePhone: true, requirePhotos: true });
  assert.equal(top.length, 1);
  assert.equal(top[0].price, 1895);
  assert.equal(top[0].value_score, 68);

  const summary = summarizeMarket(sampleListings, { location: "San Francisco, CA" });
  assert.equal(summary.actor, ACTOR_URL);
  assert.equal(summary.totalListings, 3);
  assert.equal(summary.rentMinUsd, 1895);
  assert.equal(summary.rentMedianUsd, 2895);
  assert.equal(summary.rentMaxUsd, 3620);
  assert.equal(summary.phoneCount, 3);
  assert.equal(summary.photoCount, 3);
  assert.equal(summary.avgValueScore, 60);
  assert.equal(summary.topValueListings[0].value_score, 68);
});

test("tools/call invokes mocked Apify fetch with Bearer token", async () => {
  let seenUrl = "";
  let seenAuth = "";
  let seenBody = null;
  const mockFetch = async (url, init) => {
    seenUrl = url;
    seenAuth = init.headers.Authorization;
    seenBody = JSON.parse(init.body);
    return { ok: true, status: 201, text: async () => JSON.stringify(sampleListings) };
  };
  const resp = await handleRpcMessage(
    {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "search_rent_com_listings",
        arguments: { location: "San Francisco, CA", propertyType: "apartments", maxListings: 3, maxTotalChargeUsd: 0.2 },
      },
    },
    { token: "test-apify-token", fetchImpl: mockFetch }
  );
  assert.equal(resp.result.isError, false);
  assert.equal(seenAuth, "Bearer test-apify-token");
  assert.match(seenUrl, /benthepythondev~rent-com-scraper\/run-sync-get-dataset-items/);
  assert.match(seenUrl, /maxTotalChargeUsd=0\.2/);
  assert.equal(seenBody.mode, "search");
  assert.equal(seenBody.location, "San Francisco, CA");
  assert.equal(resp.result.structuredContent.count, 3);
});
