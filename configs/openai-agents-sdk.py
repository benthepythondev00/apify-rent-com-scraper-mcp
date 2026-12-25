"""OpenAI Agents SDK example connecting to the local MIT Rent.com Scraper MCP stdio server."""
import asyncio
import os
from agents import Agent, Runner
from agents.mcp import MCPServerStdio


async def main() -> None:
    async with MCPServerStdio(
        params={
            "command": "node",
            "args": ["/ABSOLUTE/PATH/TO/apify-rent-com-scraper-mcp/src/server.mjs"],
            "env": {"APIFY_TOKEN": os.environ["APIFY_TOKEN"]},
        }
    ) as server:
        agent = Agent(
            name="Rent.com Rental Analyst",
            instructions="Use the Rent.com Scraper MCP tools to search and rank US apartment listings.",
            mcp_servers=[server],
        )
        result = await Runner.run(
            agent,
            "Find up to 10 apartments in San Francisco, CA under $3,200/month and rank by value_score.",
        )
        print(result.final_output)


if __name__ == "__main__":
    asyncio.run(main())
