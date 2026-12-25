#!/usr/bin/env python3
"""Zero-dependency MIT-licensed Python MCP stdio server for Rent.com Scraper - Apartment & Rental Listings on Apify.

Actor URL: https://apify.com/benthepythondev/rent-com-scraper
Hosted MCP: https://mcp.apify.com/?actors=benthepythondev/rent-com-scraper
Endpoint: POST https://api.apify.com/v2/acts/benthepythondev~rent-com-scraper/run-sync-get-dataset-items
"""
from __future__ import annotations

import json
import os
import re
import statistics
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable

SERVER_NAME = "apify-rent-com-scraper-mcp"
SERVER_VERSION = "1.0.0"
PROTOCOL_VERSION = "2025-06-18"
ACTOR_SLUG = "benthepythondev~rent-com-scraper"
ACTOR_URL = "https://apify.com/benthepythondev/rent-com-scraper"
HOSTED_MCP_URL = "https://mcp.apify.com/?actors=benthepythondev/rent-com-scraper"
APIFY_SYNC_URL = f"https://api.apify.com/v2/acts/{ACTOR_SLUG}/run-sync-get-dataset-items"

MAX_LISTINGS = 500
PROPERTY_TYPES = ("apartments", "houses", "condos", "townhomes")
PET_POLICIES = ("any", "pet-friendly", "dogs", "cats")
TOOL_ANNOTATIONS = {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": True}

SHARED_SEARCH_PROPERTIES: dict[str, Any] = {
    "location": {"type": "string", "default": "San Francisco, CA"},
    "propertyType": {"type": "string", "enum": list(PROPERTY_TYPES), "default": "apartments"},
    "minPrice": {"type": "integer", "minimum": 0, "maximum": 100000},
    "maxPrice": {"type": "integer", "minimum": 0, "maximum": 100000},
    "minBeds": {"type": "integer", "minimum": 0, "maximum": 5},
    "maxBeds": {"type": "integer", "minimum": 0, "maximum": 10},
    "petsAllowed": {"type": "string", "enum": list(PET_POLICIES), "default": "any"},
    "minSqft": {"type": "integer", "minimum": 100, "maximum": 5000},
    "maxListings": {"type": "integer", "minimum": 1, "maximum": MAX_LISTINGS, "default": 20},
    "includePhotos": {"type": "boolean", "default": True},
    "maxTotalChargeUsd": {"type": "number", "minimum": 0.01, "maximum": 100},
}

TOOLS = [
    {"name": "search_rent_com_listings", "title": "Search Rent.com Listings", "description": "Search US rental listings on Rent.com via Apify with city, price, beds, sqft, and pet filters.", "annotations": TOOL_ANNOTATIONS, "inputSchema": {"type": "object", "properties": SHARED_SEARCH_PROPERTIES, "additionalProperties": False}},
    {"name": "scrape_rent_com_urls", "title": "Scrape Direct Rent.com Listing URLs", "description": "Scrape one or more exact Rent.com listing URLs in direct_urls mode for bathrooms, description, amenities, photos, and value_score.", "annotations": TOOL_ANNOTATIONS, "inputSchema": {"type": "object", "required": ["listingUrls"], "properties": {"listingUrls": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 50}, "includePhotos": {"type": "boolean", "default": True}, "maxTotalChargeUsd": {"type": "number", "minimum": 0.01, "maximum": 100}}, "additionalProperties": False}},
    {"name": "find_best_value_rent_com_listings", "title": "Find Best-Value Rent.com Listings", "description": "Filter and rank Rent.com listings by 0-100 value_score descending, with optional phone and photo filters.", "annotations": TOOL_ANNOTATIONS, "inputSchema": {"type": "object", "properties": {**SHARED_SEARCH_PROPERTIES, "minValueScore": {"type": "integer", "minimum": 0, "maximum": 100, "default": 50}, "requirePhone": {"type": "boolean", "default": False}, "requirePhotos": {"type": "boolean", "default": False}}, "additionalProperties": False}},
    {"name": "summarize_rent_com_market", "title": "Summarize Rent.com City Rental Market", "description": "Compute Rent.com city market benchmarks (min/median/max rent, average value_score, bedroom breakdown, and top 5 listings).", "annotations": TOOL_ANNOTATIONS, "inputSchema": {"type": "object", "properties": SHARED_SEARCH_PROPERTIES, "additionalProperties": False}},
]


def _clamp_int(value: Any, min_val: int, max_val: int, fallback: int) -> int:
    if value is None or value == "":
        return fallback
    if isinstance(value, bool):
        raise ValueError(f"Expected integer, got boolean {value!r}")
    iv = int(value)
    if iv < min_val or iv > max_val:
        raise ValueError(f"Value {iv} out of range [{min_val}, {max_val}]")
    return iv


def build_search_payload(args: dict[str, Any] | None = None) -> dict[str, Any]:
    args = args or {}
    location = str(args.get("location", "San Francisco, CA")).strip()
    if not location:
        raise ValueError("location must be a non-empty US city and state string")
    property_type = str(args.get("propertyType", "apartments")).strip()
    if property_type not in PROPERTY_TYPES:
        raise ValueError(f"propertyType must be one of: {', '.join(PROPERTY_TYPES)}")
    pets_allowed = str(args.get("petsAllowed", "any")).strip()
    if pets_allowed not in PET_POLICIES:
        raise ValueError(f"petsAllowed must be one of: {', '.join(PET_POLICIES)}")

    payload: dict[str, Any] = {
        "mode": "search",
        "location": location,
        "propertyType": property_type,
        "petsAllowed": pets_allowed,
        "maxListings": _clamp_int(args.get("maxListings"), 1, MAX_LISTINGS, 20),
        "includePhotos": True if args.get("includePhotos") is None else bool(args.get("includePhotos")),
        "debugMode": False,
    }
    if args.get("minPrice") is not None:
        payload["minPrice"] = _clamp_int(args.get("minPrice"), 0, 100000, 0)
    if args.get("maxPrice") is not None:
        payload["maxPrice"] = _clamp_int(args.get("maxPrice"), 0, 100000, 0)
    if "minPrice" in payload and "maxPrice" in payload and payload["minPrice"] > payload["maxPrice"]:
        raise ValueError("minPrice cannot exceed maxPrice")
    if args.get("minBeds") is not None:
        payload["minBeds"] = _clamp_int(args.get("minBeds"), 0, 5, 0)
    if args.get("maxBeds") is not None:
        payload["maxBeds"] = _clamp_int(args.get("maxBeds"), 0, 10, 5)
    if "minBeds" in payload and "maxBeds" in payload and payload["minBeds"] > payload["maxBeds"]:
        raise ValueError("minBeds cannot exceed maxBeds")
    if args.get("minSqft") is not None:
        payload["minSqft"] = _clamp_int(args.get("minSqft"), 100, 5000, 500)
    return payload


def build_direct_urls_payload(args: dict[str, Any] | None = None) -> dict[str, Any]:
    args = args or {}
    raw = args.get("listingUrls")
    if not isinstance(raw, list) or not raw:
        raise ValueError("listingUrls must be a non-empty list of Rent.com listing URLs")
    if len(raw) > 50:
        raise ValueError("listingUrls supports at most 50 URLs per call")
    cleaned = [str(item).strip() for item in raw if str(item).strip()]
    if not cleaned:
        raise ValueError("listingUrls must contain at least one valid URL")
    for url in cleaned:
        if not re.match(r"^https://(www\.)?rent\.com/", url, re.IGNORECASE):
            raise ValueError(f"Invalid Rent.com URL: {url}")
    return {
        "mode": "direct_urls",
        "listingUrls": cleaned,
        "maxListings": len(cleaned),
        "includePhotos": True if args.get("includePhotos") is None else bool(args.get("includePhotos")),
        "debugMode": False,
    }


def build_apify_url(max_total_charge_usd: Any = None) -> str:
    params = {"clean": "true", "format": "json"}
    if max_total_charge_usd is not None and max_total_charge_usd != "":
        cap = float(max_total_charge_usd)
        if cap < 0.01 or cap > 100:
            raise ValueError("maxTotalChargeUsd must be between 0.01 and 100")
        params["maxTotalChargeUsd"] = str(cap)
    return f"{APIFY_SYNC_URL}?{urllib.parse.urlencode(params)}"


def call_apify_actor(
    payload: dict[str, Any],
    *,
    token: str | None = None,
    max_total_charge_usd: Any = None,
    http_post: Callable[[str, dict[str, str], bytes], tuple[int, str]] | None = None,
) -> list[dict[str, Any]]:
    tok = (token if token is not None else os.environ.get("APIFY_TOKEN", "")).strip()
    if not tok:
        raise RuntimeError("APIFY_TOKEN environment variable is required. Get a token at https://console.apify.com/settings/integrations")
    url = build_apify_url(max_total_charge_usd)
    headers = {"Authorization": f"Bearer {tok}", "Content-Type": "application/json", "Accept": "application/json"}
    body = json.dumps(payload).encode("utf-8")
    if http_post is not None:
        status, text = http_post(url, headers, body)
    else:
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                status, text = resp.status, resp.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            status, text = exc.code, exc.read().decode("utf-8", errors="replace")
    if status < 200 or status >= 300:
        raise RuntimeError(f"Apify API error HTTP {status}: {text[:300]}")
    parsed = json.loads(text)
    if not isinstance(parsed, list):
        raise RuntimeError("Unexpected Apify dataset response: expected JSON array")
    return [row for row in parsed if isinstance(row, dict) and row.get("status") != "no_results" and (row.get("url") or row.get("address") or row.get("price"))]


def filter_and_rank_listings(rows: list[dict[str, Any]], args: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    args = args or {}
    min_score = _clamp_int(args.get("minValueScore"), 0, 100, 50)
    require_phone = bool(args.get("requirePhone", False))
    require_photos = bool(args.get("requirePhotos", False))
    matched = []
    for row in rows:
        if int(row.get("value_score") or 0) < min_score:
            continue
        if require_phone and not str(row.get("phone") or "").strip():
            continue
        if require_photos and not (isinstance(row.get("photos"), list) and len(row["photos"]) > 0):
            continue
        matched.append(row)
    matched.sort(key=lambda r: (-int(r.get("value_score") or 0), float(r.get("price") or 1e9)))
    return matched


def summarize_market(rows: list[dict[str, Any]], query: dict[str, Any] | None = None) -> dict[str, Any]:
    rents = [float(r["price"]) for r in rows if r.get("price") and float(r["price"]) > 0]
    scores = [float(r["value_score"]) for r in rows if r.get("value_score") is not None]
    phone_count = sum(1 for r in rows if str(r.get("phone") or "").strip())
    photo_count = sum(1 for r in rows if isinstance(r.get("photos"), list) and len(r["photos"]) > 0)
    bedroom_breakdown: dict[str, int] = {}
    for row in rows:
        beds = row.get("bedrooms")
        key = "studio" if beds == 0 else ("unspecified" if beds is None else f"{beds}bd")
        bedroom_breakdown[key] = bedroom_breakdown.get(key, 0) + 1
    top_listings = [
        {
            "property_name": r.get("property_name"),
            "address": r.get("address"),
            "price": r.get("price"),
            "price_text": r.get("price_text"),
            "bedrooms": r.get("bedrooms"),
            "phone": r.get("phone"),
            "value_score": r.get("value_score"),
            "url": r.get("url"),
        }
        for r in filter_and_rank_listings(rows, {"minValueScore": 0})[:5]
    ]
    return {
        "actor": ACTOR_URL,
        "query": query or {},
        "totalListings": len(rows),
        "phoneCount": phone_count,
        "phoneSharePct": round((phone_count / len(rows)) * 100, 1) if rows else 0.0,
        "photoCount": photo_count,
        "photoSharePct": round((photo_count / len(rows)) * 100, 1) if rows else 0.0,
        "rentMinUsd": min(rents) if rents else None,
        "rentMedianUsd": statistics.median(rents) if rents else None,
        "rentMaxUsd": max(rents) if rents else None,
        "avgValueScore": round(sum(scores) / len(scores), 1) if scores else None,
        "bedroomBreakdown": bedroom_breakdown,
        "topValueListings": top_listings,
    }


def handle_tool_call(
    name: str,
    args: dict[str, Any] | None = None,
    *,
    token: str | None = None,
    http_post: Callable[[str, dict[str, str], bytes], tuple[int, str]] | None = None,
) -> dict[str, Any]:
    args = args or {}
    if name == "search_rent_com_listings":
        payload = build_search_payload(args)
        listings = call_apify_actor(payload, token=token, max_total_charge_usd=args.get("maxTotalChargeUsd"), http_post=http_post)
        return {"actor": ACTOR_URL, "query": payload, "count": len(listings), "listings": listings}
    if name == "scrape_rent_com_urls":
        payload = build_direct_urls_payload(args)
        listings = call_apify_actor(payload, token=token, max_total_charge_usd=args.get("maxTotalChargeUsd"), http_post=http_post)
        return {"actor": ACTOR_URL, "query": payload, "count": len(listings), "listings": listings}
    if name == "find_best_value_rent_com_listings":
        payload = build_search_payload(args)
        raw = call_apify_actor(payload, token=token, max_total_charge_usd=args.get("maxTotalChargeUsd"), http_post=http_post)
        listings = filter_and_rank_listings(raw, args)
        return {"actor": ACTOR_URL, "query": payload, "totalFetched": len(raw), "matchedCount": len(listings), "listings": listings}
    if name == "summarize_rent_com_market":
        payload = build_search_payload(args)
        raw = call_apify_actor(payload, token=token, max_total_charge_usd=args.get("maxTotalChargeUsd"), http_post=http_post)
        return summarize_market(raw, payload)
    raise ValueError(f"Unknown tool: {name}")


def handle_rpc_message(
    msg: dict[str, Any],
    *,
    token: str | None = None,
    http_post: Callable[[str, dict[str, str], bytes], tuple[int, str]] | None = None,
) -> dict[str, Any] | None:
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or not isinstance(msg.get("method"), str):
        return {"jsonrpc": "2.0", "id": msg.get("id") if isinstance(msg, dict) else None, "error": {"code": -32600, "message": "Invalid JSON-RPC 2.0 request"}}
    if "id" not in msg:
        return None
    req_id, method = msg["id"], msg["method"]
    try:
        if method == "initialize":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"protocolVersion": PROTOCOL_VERSION, "capabilities": {"tools": {}}, "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION}}}
        if method == "ping":
            return {"jsonrpc": "2.0", "id": req_id, "result": {}}
        if method == "tools/list":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}}
        if method == "tools/call":
            params = msg.get("params") or {}
            data = handle_tool_call(params.get("name", ""), params.get("arguments") or {}, token=token, http_post=http_post)
            return {"jsonrpc": "2.0", "id": req_id, "result": {"content": [{"type": "text", "text": json.dumps(data, indent=2)}], "structuredContent": data, "isError": False}}
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"Method not found: {method}"}}
    except Exception as exc:
        if method == "tools/call":
            return {"jsonrpc": "2.0", "id": req_id, "result": {"content": [{"type": "text", "text": f"Error: {exc}"}], "isError": True}}
        return {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32603, "message": str(exc)}}


def main() -> int:
    for line in sys.stdin:
        trimmed = line.strip()
        if not trimmed:
            continue
        try:
            parsed = json.loads(trimmed)
        except json.JSONDecodeError:
            sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}) + "\n")
            sys.stdout.flush()
            continue
        resp = handle_rpc_message(parsed)
        if resp is not None:
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
