import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import express from "express";
import { z } from "zod";
import crypto from "node:crypto";

// ── Configuration ─────────────────────────────────────────────────────────────

const TRUSTMRR_API_BASE = "https://trustmrr.com/api/v1";

const isHttpMode = process.argv.includes("--http") || !!process.env.PORT;

// ── API Helpers ──────────────────────────────────────────────────────────────

async function makeApiRequest(endpoint: string, params: any = {}, apiKey: string) {
    const key = apiKey || process.env.TRUSTMRR_API_KEY || "";
    if (!key) {
        throw new Error("No TrustMRR API key provided. Set TRUSTMRR_API_KEY env var or pass via Authorization header.");
    }

    const url = new URL(`${TRUSTMRR_API_BASE}/${endpoint}`);
    Object.entries(params).forEach(([k, v]) => {
        if (v !== undefined) url.searchParams.append(k, String(v));
    });

    const response = await fetch(url.toString(), {
        headers: {
            "Authorization": `Bearer ${key}`,
            "Accept": "application/json",
            "User-Agent": "TrustMRR-MCP-Server/1.0"
        }
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`TrustMRR API error: ${response.status} ${response.statusText} ${errorText ? `(${errorText})` : ""}`);
    }

    return response.json();
}

function formatCurrency(cents: number | undefined): string {
    if (cents === undefined || cents === null) return "N/A";
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function formatStartup(s: any, verbose = false): string {
    let output = `[${s.name.toUpperCase()}] (${s.slug})\n`;
    output += `MRR: ${formatCurrency(s.mrr)}\n`;
    output += `Revenue (30d): ${formatCurrency(s.revenue)}\n`;
    output += `Growth (30d): ${s.growth || 0}%\n`;
    output += `Category: ${s.category}\n`;
    if (s.onSale) {
        output += `FOR SALE: ${formatCurrency(s.price)} (${s.multiple}x revenue)\n`;
    }
    output += `X/Twitter: @${s.xHandle || "n/a"}\n`;

    if (verbose) {
        if (s.description) output += `\nDescription: ${s.description}\n`;
        if (s.techStack && s.techStack.length > 0) output += `Tech Stack: ${s.techStack.join(", ")}\n`;
        if (s.cofounders && s.cofounders.length > 0) {
            output += `Founders: ${s.cofounders.map((c: any) => `@${c.xHandle}`).join(", ")}\n`;
        }
    } else if (s.description) {
        output += `Description: ${s.description.substring(0, 100)}...\n`;
    }

    return output;
}

// ── Tool Registration ────────────────────────────────────────────────────────

function registerToolsWithKey(server: McpServer, apiKey: string) {
    server.tool(
        "list_startups",
        "List startups with verified revenue data. Supports filtering by category, revenue, MRR, growth, and more.",
        {
            onSale: z.boolean().optional().describe("Filter by startups currently for sale"),
            category: z.string().optional().describe("Filter by category (e.g., ai, saas, developer-tools)"),
            minRevenue: z.number().optional().describe("Minimum monthly revenue in USD"),
            maxRevenue: z.number().optional().describe("Maximum monthly revenue in USD"),
            minMrr: z.number().optional().describe("Minimum Monthly Recurring Revenue (MRR) in USD"),
            maxMrr: z.number().optional().describe("Maximum Monthly Recurring Revenue (MRR) in USD"),
            minGrowth: z.number().optional().describe("Minimum 30-day growth percentage (e.g. 5 for 5%)"),
            maxGrowth: z.number().optional().describe("Maximum 30-day growth percentage"),
            minPrice: z.number().optional().describe("Minimum asking price in USD (only for startups on sale)"),
            maxPrice: z.number().optional().describe("Maximum asking price in USD (only for startups on sale)"),
            xHandle: z.string().optional().describe("Filter by founder's X/Twitter handle"),
            page: z.number().optional().describe("Page number for pagination"),
            limit: z.number().optional().describe("Number of results per page (max 100)"),
            sort: z.enum([
                "revenue-desc", "revenue-asc", "price-desc", "price-asc",
                "multiple-asc", "multiple-desc", "growth-desc", "growth-asc",
                "listed-desc", "listed-asc", "best-deal"
            ]).optional().describe("Sort option")
        },
        async (args) => {
            const data = await makeApiRequest("startups", args, apiKey);
            if (!data.startups) return { content: [{ type: "text", text: "No startups found matching your criteria." }] };

            const formatted = data.startups.map((s: any) => formatStartup(s)).join("\n---\n\n");
            const meta = `Total results: ${data.total}\nPage: ${data.page} of ${data.totalPages}\n\n`;

            return {
                content: [{ type: "text", text: meta + formatted }]
            };
        }
    );

    server.tool(
        "get_startup",
        "Get full details for a single startup by its slug. Includes description, tech stack, and founder info.",
        {
            slug: z.string().describe("The unique slug of the startup (e.g., 'shipfast')")
        },
        async ({ slug }) => {
            const data = await makeApiRequest(`startups/${slug}`, {}, apiKey);
            if (!data.startup) return { content: [{ type: "text", text: `Startup '${slug}' not found.` }] };

            return {
                content: [{ type: "text", text: formatStartup(data.startup, true) }]
            };
        }
    );

    server.tool(
        "search_startups_by_founder",
        "Find all startups for a specific founder using their X/Twitter handle.",
        {
            xHandle: z.string().describe("The X/Twitter handle of the founder (without @)")
        },
        async ({ xHandle }) => {
            const data = await makeApiRequest("startups", { xHandle }, apiKey);
            if (!data.startups || data.startups.length === 0) {
                return { content: [{ type: "text", text: `No startups found for founder @${xHandle}.` }] };
            }

            const formatted = data.startups.map((s: any) => formatStartup(s)).join("\n---\n\n");
            return {
                content: [{ type: "text", text: `Found ${data.total} startups by @${xHandle}:\n\n` + formatted }]
            };
        }
    );

    server.tool(
        "find_deals",
        "Find the best acquisition deals — startups for sale sorted by lowest revenue multiple.",
        {
            category: z.string().optional().describe("Filter by category"),
            maxPrice: z.number().optional().describe("Maximum asking price in USD"),
            minRevenue: z.number().optional().describe("Minimum monthly revenue in USD")
        },
        async (args) => {
            const params = {
                ...args,
                onSale: true,
                sort: "multiple-asc"
            };
            const data = await makeApiRequest("startups", params, apiKey);
            if (!data.startups || data.startups.length === 0) {
                return { content: [{ type: "text", text: "No acquisition deals found matching your criteria." }] };
            }

            const formatted = data.startups.map((s: any) => formatStartup(s)).join("\n---\n\n");
            return {
                content: [{ type: "text", text: `Best acquisition deals found (${data.total}):\n\n` + formatted }]
            };
        }
    );
}

// ── Server Implementations ─────────────────────────────────────────────────────

async function startStdio() {
    const server = new McpServer({
        name: "trustmrr",
        version: "1.0.0",
    });

    registerToolsWithKey(server, process.env.TRUSTMRR_API_KEY || "");

    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("TrustMRR MCP Server (stdio) running");
}

async function startHttp() {
    const app = express();
    app.use(express.json());

    // Map to store transports by session ID
    const transports = new Map<string, StreamableHTTPServerTransport>();

    // Root route for health visibility
    app.get("/", (_req, res) => {
        res.send(`
      <h1>TrustMRR MCP Server</h1>
      <p>Status: 🟢 Running</p>
      <p>This is a Model Context Protocol server. To use it, connect via an MCP-compatible client like Claude Desktop, Cursor, or Claude Code.</p>
      <p>Endpoint: <code>/mcp</code></p>
      <p>Documentation: <a href="https://github.com/bartlomiejgolebiowski/trustmrr-mcp">GitHub</a></p>
    `);
    });

    // Health check JSON
    app.get("/health", (_req, res) => {
        res.json({ status: "ok", server: "trustmrr-mcp" });
    });

    // Handle MCP requests (POST and GET for SSE)
    app.all("/mcp", async (req, res) => {
        // Extract API key from Authorization header or query parameter
        const authHeader = req.headers.authorization;
        const queryApiKey = req.query.apiKey as string | undefined;
        let sessionApiKey = "";

        if (authHeader?.startsWith("Bearer ")) {
            sessionApiKey = authHeader.slice(7);
        } else if (queryApiKey) {
            sessionApiKey = queryApiKey;
        }

        const sessionId = req.headers["mcp-session-id"] as string | undefined;

        try {
            // Case 1: Existing session (SSE or subsequent POSTs)
            if (sessionId && transports.has(sessionId)) {
                const transport = transports.get(sessionId)!;
                await transport.handleRequest(req, res, req.body);
                return;
            }

            // Case 2: New initialization request
            const isInitialize = req.method === "POST" && req.body?.method === "initialize";
            if (!sessionId && isInitialize) {
                const transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: () => crypto.randomUUID(),
                    onsessioninitialized: (id) => {
                        console.log(`Session initialized: ${id}`);
                        transports.set(id, transport);
                    }
                });

                transport.onclose = () => {
                    const id = transport.sessionId;
                    if (id) {
                        console.log(`Session closed: ${id}`);
                        transports.delete(id);
                    }
                };

                // Create isolated server instance for this session
                const server = new McpServer({
                    name: "trustmrr",
                    version: "1.0.0",
                });

                // Capture the current sessionApiKey for all tool handlers on this instance
                registerToolsWithKey(server, sessionApiKey || process.env.TRUSTMRR_API_KEY || "");

                // CRITICAL: Connect MUST happen before HANDLE
                await server.connect(transport);
                await transport.handleRequest(req, res, req.body);
                return;
            }

            // Case 3: GET request for SSE without session ID (invalid) or after initialization
            if (req.method === "GET" && sessionId && transports.has(sessionId)) {
                const transport = transports.get(sessionId)!;
                await transport.handleRequest(req, res);
                return;
            }

            // Fail-safe: Missing session or invalid method
            res.status(400).json({
                jsonrpc: "2.0",
                error: {
                    code: -32000,
                    message: "Bad Request: No active session or invalid initialization. Direct browser access to /mcp is not supported."
                },
                id: null
            });
        } catch (error) {
            console.error("MCP Error:", error);
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: "2.0",
                    error: { code: -32603, message: "Internal server error" },
                    id: null
                });
            }
        }
    });

    const port = parseInt(process.env.PORT || "3000", 10);
    app.listen(port, "0.0.0.0", () => {
        console.error(`TrustMRR MCP Server (HTTP) listening on port ${port}`);
    });
}

// ── Start ──────────────────────────────────────────────────────────────────────

async function main() {
    if (isHttpMode) {
        await startHttp();
    } else {
        await startStdio();
    }
}

main().catch((error) => {
    console.error("Fatal error:", error);
    process.exit(1);
});
