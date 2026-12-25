import json
import pathlib
import sys
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "python"))

import rent_com_apify_mcp as mcp  # noqa: E402


class TestRentComApifyMcp(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.sample = json.loads((REPO_ROOT / "examples" / "live-sample-listings.json").read_text(encoding="utf-8"))

    def test_initialize_and_tools_list(self) -> None:
        init = mcp.handle_rpc_message({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        self.assertEqual(init["result"]["serverInfo"]["name"], "apify-rent-com-scraper-mcp")
        listed = mcp.handle_rpc_message({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
        tools = listed["result"]["tools"]
        self.assertEqual(len(tools), 4)
        for tool in tools:
            self.assertTrue(tool["annotations"]["readOnlyHint"])
            self.assertFalse(tool["annotations"]["destructiveHint"])

    def test_payload_builders(self) -> None:
        p = mcp.build_search_payload({"location": "Austin, TX", "petsAllowed": "dogs", "maxListings": 10})
        self.assertEqual(p["mode"], "search")
        self.assertEqual(p["location"], "Austin, TX")
        self.assertEqual(p["petsAllowed"], "dogs")

        d = mcp.build_direct_urls_payload(
            {"listingUrls": ["https://www.rent.com/apartment/555-ofarrell-street-san-francisco-ca-lc6830231"]}
        )
        self.assertEqual(d["mode"], "direct_urls")
        self.assertEqual(len(d["listingUrls"]), 1)

        with self.assertRaises(ValueError):
            mcp.build_search_payload({"minPrice": 4000, "maxPrice": 2000})
        with self.assertRaises(ValueError):
            mcp.build_search_payload({"petsAllowed": "invalid"})
        with self.assertRaises(ValueError):
            mcp.build_direct_urls_payload({"listingUrls": ["https://example.com/bad"]})

    def test_tools_call_with_mock_http(self) -> None:
        seen = {}

        def fake_post(url: str, headers: dict[str, str], body: bytes) -> tuple[int, str]:
            seen["url"] = url
            seen["auth"] = headers["Authorization"]
            seen["payload"] = json.loads(body.decode("utf-8"))
            return 201, json.dumps(self.sample)

        resp = mcp.handle_rpc_message(
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": {
                    "name": "summarize_rent_com_market",
                    "arguments": {"location": "San Francisco, CA", "maxListings": 3, "maxTotalChargeUsd": 0.2},
                },
            },
            token="test-token",
            http_post=fake_post,
        )
        self.assertFalse(resp["result"]["isError"])
        self.assertEqual(seen["auth"], "Bearer test-token")
        self.assertIn("maxTotalChargeUsd=0.2", seen["url"])
        summary = resp["result"]["structuredContent"]
        self.assertEqual(summary["totalListings"], 3)
        self.assertEqual(summary["rentMinUsd"], 1895.0)
        self.assertEqual(summary["rentMedianUsd"], 2895.0)
        self.assertEqual(summary["rentMaxUsd"], 3620.0)
        self.assertEqual(summary["avgValueScore"], 60.0)
        self.assertEqual(summary["phoneCount"], 3)

    def test_bundle_metadata_and_json_files(self) -> None:
        server_json = json.loads((REPO_ROOT / "server.json").read_text(encoding="utf-8"))
        self.assertEqual(server_json["name"], "io.github.benthepythondev00/rent-com-scraper")
        self.assertEqual(server_json["websiteUrl"], mcp.ACTOR_URL)
        self.assertEqual(server_json["version"], "1.0.0")
        schema = json.loads((REPO_ROOT / "schema.jsonld").read_text(encoding="utf-8"))
        self.assertEqual(schema["@context"], "https://schema.org")
        self.assertEqual(schema["@graph"][0]["@type"], "SoftwareSourceCode")


if __name__ == "__main__":
    unittest.main()
