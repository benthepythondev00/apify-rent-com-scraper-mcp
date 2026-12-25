#!/usr/bin/env node
/**
 * Zero-dependency MIT-licensed MCP stdio server for:
 * Rent.com Scraper - Apartment & Rental Listings on Apify.
 *
 * Actor URL: https://apify.com/benthepythondev/rent-com-scraper
 * Hosted MCP: https://mcp.apify.com/?actors=benthepythondev/rent-com-scraper
 * Endpoint: POST https://api.apify.com/v2/acts/benthepythondev~rent-com-scraper/run-sync-get-dataset-items
 */

import readline from "node:readline";
import { fileURLToPath } from "node:url";

export const SERVER_NAME = "apify-rent-com-scraper-mcp";
export const SERVER_VERSION = "1.0.0";
export const PROTOCOL_VERSION = "2025-06-18";
export const ACTOR_SLUG = "benthepythondev~rent-com-scraper";
export const ACTOR_URL = "https://apify.com/benthepythondev/rent-com-scraper";
export const HOSTED_MCP_URL = "https://mcp.apify.com/?actors=benthepythondev/rent-com-scraper";
export const APIFY_SYNC_URL = `https://api.apify.com/v2/acts/${ACTOR_SLUG}/run-sync-get-dataset-items`;

export const MAX_LISTINGS = 500;
export const PROPERTY_TYPES = ["apartments", "houses", "condos", "townhomes"];
export const PET_POLICIES = ["any", "pet-friendly", "dogs", "cats"];

const TOOL_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const SHARED_SEARCH_PROPERTIES = {
  location: {
    type: "string",
    default: "San Francisco, CA",
    description: "US city and state to search on Rent.com (e.g. 'San Francisco, CA', 'Austin, TX', 'New York, NY').",
  },
  propertyType: {
    type: "string",
    enum: PROPERTY_TYPES,
    default: "apartments",
    description: "Rent.com property category: apartments, houses, condos, or townhomes.",
  },
  minPrice: { type: "integer", minimum: 0, maximum: 100000, description: "Minimum monthly rent in USD." },
  maxPrice: { type: "integer", minimum: 0, maximum: 100000, description: "Maximum monthly rent in USD." },
  minBeds: { type: "integer", minimum: 0, maximum: 5, description: "Minimum bedrooms (0 for studio, up to 5)." },
  maxBeds: { type: "integer", minimum: 0, maximum: 10, description: "Maximum bedrooms." },
  petsAllowed: {
    type: "string",
    enum: PET_POLICIES,
    default: "any",
    description: "Pet policy filter: any, pet-friendly, dogs, or cats.",
  },
  minSqft: { type: "integer", minimum: 100, maximum: 5000, description: "Minimum square footage (100 to 5000)." },
  maxListings: {
    type: "integer",
    minimum: 1,
    maximum: MAX_LISTINGS,
    default: 20,
    description: "Maximum listings to return (1 to 500, default 20).",
  },
  includePhotos: { type: "boolean", default: true, description: "Include listing photo URLs (default true)." },
  maxTotalChargeUsd: {
    type: "number",
    minimum: 0.01,
    maximum: 100,
    description: "Optional Apify run spend cap in USD passed as query parameter maxTotalChargeUsd.",
  },
};

export const TOOLS = [
  {
    name: "search_rent_com_listings",
    title: "Search Rent.com Listings",
    description: "Search US rental listings on Rent.com via the benthepythondev/rent-com-scraper Apify Actor with city, property type, monthly rent range, bedroom, sqft, and pet policy filters.",
    annotations: TOOL_ANNOTATIONS,
    inputSchema: { type: "object", properties: SHARED_SEARCH_PROPERTIES, additionalProperties: false },
  },
  {
    name: "scrape_rent_com_urls",
    title: "Scrape Direct Rent.com Listing URLs",
    description: "Run benthepythondev/rent-com-scraper in direct_urls mode for one or more exact Rent.com apartment or property URLs to extract detail-page bathrooms, description, amenities, phone, up to 20 photos, and 0-100 value_score.",
    annotations: TOOL_ANNOTATIONS,
    inputSchema: {
      type: "object",
      required: ["listingUrls"],
      properties: {
        listingUrls: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          maxItems: 50,
          description: "One or more direct https://www.rent.com/... listing URLs.",
        },
        includePhotos: { type: "boolean", default: true, description: "Include listing photo URLs (default true)." },
        maxTotalChargeUsd: {
          type: "number",
          minimum: 0.01,
          maximum: 100,
          description: "Optional Apify run spend cap in USD passed as query parameter maxTotalChargeUsd.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "find_best_value_rent_com_listings",
    title: "Find Best-Value Rent.com Listings",
    description: "Search Rent.com listings and filter/rank units by 0-100 value_score descending (tie-broken by lowest monthly rent), with optional filters for minimum value_score, contact phone presence, and photo presence.",
    annotations: TOOL_ANNOTATIONS,
    inputSchema: {
      type: "object",
      properties: {
        ...SHARED_SEARCH_PROPERTIES,
        minValueScore: { type: "integer", minimum: 0, maximum: 100, default: 50, description: "Minimum 0-100 value_score to keep (default 50)." },
        requirePhone: { type: "boolean", default: false, description: "Keep only listings that include a contact phone number." },
        requirePhotos: { type: "boolean", default: false, description: "Keep only listings with at least one photo URL." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "summarize_rent_com_market",
    title: "Summarize Rent.com City Rental Market",
    description: "Fetch Rent.com listings for a US city and compute market benchmarks: listing count, min/median/max monthly rent, average value_score, phone and photo coverage, bedroom breakdown, and top 5 best-value listings.",
    annotations: TOOL_ANNOTATIONS,
    inputSchema: { type: "object", properties: SHARED_SEARCH_PROPERTIES, additionalProperties: false },
  },
];

function clampInt(value, minVal, maxVal, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") throw new Error(`Expected an integer, got boolean ${value}`);
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error(`Expected an integer, got ${JSON.stringify(value)}`);
  const i = Math.trunc(n);
  if (i < minVal || i > maxVal) throw new Error(`Value ${i} out of range [${minVal}, ${maxVal}]`);
  return i;
}

export function buildSearchPayload(args = {}) {
  const location = String(args.location ?? "San Francisco, CA").trim();
  if (!location) throw new Error("location must be a non-empty US city and state string (e.g. 'San Francisco, CA')");

  const propertyType = String(args.propertyType ?? "apartments").trim();
  if (!PROPERTY_TYPES.includes(propertyType)) {
    throw new Error(`propertyType must be one of: ${PROPERTY_TYPES.join(", ")}`);
  }

  const petsAllowed = String(args.petsAllowed ?? "any").trim();
  if (!PET_POLICIES.includes(petsAllowed)) {
    throw new Error(`petsAllowed must be one of: ${PET_POLICIES.join(", ")}`);
  }

  const payload = {
    mode: "search",
    location,
    propertyType,
    petsAllowed,
    maxListings: clampInt(args.maxListings, 1, MAX_LISTINGS, 20),
    includePhotos: args.includePhotos === undefined ? true : Boolean(args.includePhotos),
    debugMode: false,
  };

  if (args.minPrice !== undefined && args.minPrice !== null) payload.minPrice = clampInt(args.minPrice, 0, 100000, 0);
  if (args.maxPrice !== undefined && args.maxPrice !== null) payload.maxPrice = clampInt(args.maxPrice, 0, 100000, 0);
  if (payload.minPrice !== undefined && payload.maxPrice !== undefined && payload.minPrice > payload.maxPrice) {
    throw new Error("minPrice cannot exceed maxPrice");
  }
  if (args.minBeds !== undefined && args.minBeds !== null) payload.minBeds = clampInt(args.minBeds, 0, 5, 0);
  if (args.maxBeds !== undefined && args.maxBeds !== null) payload.maxBeds = clampInt(args.maxBeds, 0, 10, 5);
  if (payload.minBeds !== undefined && payload.maxBeds !== undefined && payload.minBeds > payload.maxBeds) {
    throw new Error("minBeds cannot exceed maxBeds");
  }
  if (args.minSqft !== undefined && args.minSqft !== null) payload.minSqft = clampInt(args.minSqft, 100, 5000, 500);
  return payload;
}

export function buildDirectUrlsPayload(args = {}) {
  const raw = args.listingUrls;
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("listingUrls must be a non-empty array of Rent.com listing URLs");
  }
  if (raw.length > 50) throw new Error("listingUrls supports at most 50 URLs per call");
  const cleaned = raw.map((item) => String(item ?? "").trim()).filter(Boolean);
  if (cleaned.length === 0) throw new Error("listingUrls must contain at least one valid URL");
  for (const u of cleaned) {
    if (!/^https:\/\/(www\.)?rent\.com\//i.test(u)) {
      throw new Error(`Invalid Rent.com URL: ${u}`);
    }
  }
  return {
    mode: "direct_urls",
    listingUrls: cleaned,
    maxListings: cleaned.length,
    includePhotos: args.includePhotos === undefined ? true : Boolean(args.includePhotos),
    debugMode: false,
  };
}

export function buildApifyUrl(maxTotalChargeUsd) {
  const params = new URLSearchParams({ clean: "true", format: "json" });
  if (maxTotalChargeUsd !== undefined && maxTotalChargeUsd !== null && maxTotalChargeUsd !== "") {
    const cap = Number(maxTotalChargeUsd);
    if (!Number.isFinite(cap) || cap < 0.01 || cap > 100) {
      throw new Error("maxTotalChargeUsd must be between 0.01 and 100");
    }
    params.set("maxTotalChargeUsd", String(cap));
  }
  return `${APIFY_SYNC_URL}?${params.toString()}`;
}

export async function callApifyActor(payload, options = {}) {
  const token = (options.token ?? process.env.APIFY_TOKEN ?? "").trim();
  if (!token) {
    throw new Error("APIFY_TOKEN environment variable is required. Get a token at https://console.apify.com/settings/integrations");
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const url = buildApifyUrl(options.maxTotalChargeUsd);
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Apify API error HTTP ${response.status}: ${text.slice(0, 300)}`);
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error("Unexpected Apify dataset response: expected JSON array");
  return parsed.filter((row) => row && typeof row === "object" && row.status !== "no_results" && (row.url || row.address || row.price));
}

export function filterAndRankListings(rows, args = {}) {
  const minValueScore = clampInt(args.minValueScore, 0, 100, 50);
  const requirePhone = Boolean(args.requirePhone ?? false);
  const requirePhotos = Boolean(args.requirePhotos ?? false);

  return rows
    .filter((row) => {
      if (Number(row.value_score ?? 0) < minValueScore) return false;
      if (requirePhone && !String(row.phone ?? "").trim()) return false;
      if (requirePhotos && (!Array.isArray(row.photos) || row.photos.length === 0)) return false;
      return true;
    })
    .sort((a, b) => {
      const scoreDiff = Number(b.value_score ?? 0) - Number(a.value_score ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return Number(a.price ?? Number.MAX_SAFE_INTEGER) - Number(b.price ?? Number.MAX_SAFE_INTEGER);
    });
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function summarizeMarket(rows, query = {}) {
  const rents = rows.map((r) => Number(r.price)).filter((n) => Number.isFinite(n) && n > 0);
  const scores = rows.map((r) => Number(r.value_score)).filter((n) => Number.isFinite(n));
  const phoneCount = rows.filter((r) => Boolean(String(r.phone ?? "").trim())).length;
  const photoCount = rows.filter((r) => Array.isArray(r.photos) && r.photos.length > 0).length;
  const bedroomBreakdown = {};

  for (const row of rows) {
    const key = row.bedrooms === 0 ? "studio" : row.bedrooms === null || row.bedrooms === undefined ? "unspecified" : `${row.bedrooms}bd`;
    bedroomBreakdown[key] = (bedroomBreakdown[key] || 0) + 1;
  }

  const topValueListings = filterAndRankListings(rows, { minValueScore: 0 }).slice(0, 5).map((r) => ({
    property_name: r.property_name,
    address: r.address,
    price: r.price,
    price_text: r.price_text,
    bedrooms: r.bedrooms,
    phone: r.phone,
    value_score: r.value_score,
    url: r.url,
  }));

  return {
    actor: ACTOR_URL,
    query,
    totalListings: rows.length,
    phoneCount,
    phoneSharePct: rows.length ? Math.round((phoneCount / rows.length) * 1000) / 10 : 0,
    photoCount,
    photoSharePct: rows.length ? Math.round((photoCount / rows.length) * 1000) / 10 : 0,
    rentMinUsd: rents.length ? Math.min(...rents) : null,
    rentMedianUsd: median(rents),
    rentMaxUsd: rents.length ? Math.max(...rents) : null,
    avgValueScore: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
    bedroomBreakdown,
    topValueListings,
  };
}

export async function handleToolCall(name, args = {}, options = {}) {
  if (name === "search_rent_com_listings") {
    const payload = buildSearchPayload(args);
    const listings = await callApifyActor(payload, { ...options, maxTotalChargeUsd: args.maxTotalChargeUsd });
    return { actor: ACTOR_URL, query: payload, count: listings.length, listings };
  }
  if (name === "scrape_rent_com_urls") {
    const payload = buildDirectUrlsPayload(args);
    const listings = await callApifyActor(payload, { ...options, maxTotalChargeUsd: args.maxTotalChargeUsd });
    return { actor: ACTOR_URL, query: payload, count: listings.length, listings };
  }
  if (name === "find_best_value_rent_com_listings") {
    const payload = buildSearchPayload(args);
    const raw = await callApifyActor(payload, { ...options, maxTotalChargeUsd: args.maxTotalChargeUsd });
    const listings = filterAndRankListings(raw, args);
    return { actor: ACTOR_URL, query: payload, totalFetched: raw.length, matchedCount: listings.length, listings };
  }
  if (name === "summarize_rent_com_market") {
    const payload = buildSearchPayload(args);
    const raw = await callApifyActor(payload, { ...options, maxTotalChargeUsd: args.maxTotalChargeUsd });
    return summarizeMarket(raw, payload);
  }
  throw new Error(`Unknown tool: ${name}`);
}

export async function handleRpcMessage(msg, options = {}) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return { jsonrpc: "2.0", id: msg?.id ?? null, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } };
  }
  if (msg.id === undefined) return null;
  try {
    if (msg.method === "initialize") {
      return { jsonrpc: "2.0", id: msg.id, result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: SERVER_VERSION } } };
    }
    if (msg.method === "ping") return { jsonrpc: "2.0", id: msg.id, result: {} };
    if (msg.method === "tools/list") return { jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } };
    if (msg.method === "tools/call") {
      const data = await handleToolCall(msg.params?.name, msg.params?.arguments ?? {}, options);
      return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false } };
    }
    return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  } catch (err) {
    if (msg.method === "tools/call") {
      return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true } };
    }
    return { jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: err.message } };
  }
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
      return;
    }
    const response = await handleRpcMessage(parsed);
    if (response !== null) process.stdout.write(JSON.stringify(response) + "\n");
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  startStdioServer();
}
