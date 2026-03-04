#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import express from "express";

// ── Constants ──────────────────────────────────────────────────────────────────

const API_BASE = "https://trustmrr.com/api/v1";

// ── Helpers ────────────────────────────────────────────────────────────────────

function centsToUsd(cents: number): string {
    return `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function apiRequest<T>(path: string, params?: Record<string, string>, apiKey?: string): Promise<T> {
    const url = new URL(`${API_BASE}${path}`);
    if (params) {
        for (const [key, value] of Object.entries(params)) {
            if (value !== undefined && value !== null && value !== "") {
                url.searchParams.set(key, value);
            }
        }
    }

    const key = apiKey || process.env.TRUSTMRR_API_KEY || "";

    const response = await fetch(url.toString(), {
        headers: {
            Authorization: `Bearer ${key}`,
            Accept: "application/json",
        },
    });

    if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(`TrustMRR API error ${response.status}: ${body || response.statusText}`);
    }

    return (await response.json()) as T;
}

// ── Types ──────────────────────────────────────────────────────────────────────

interface Revenue { last30Days: number; mrr: number; total: number; }

interface StartupListItem {
    name: string; slug: string; icon: string | null; description: string | null;
    website: string | null; country: string | null; foundedDate: string | null;
    category: string | null; paymentProvider: string; targetAudience: string | null;
    revenue: Revenue; customers: number; activeSubscriptions: number;
    askingPrice: number | null; profitMarginLast30Days: number | null;
    growth30d: number | null; multiple: number | null; onSale: boolean;
    firstListedForSaleAt: string | null; xHandle: string | null;
}

interface TechStackItem { slug: string; category: string; }
interface Cofounder { xHandle: string; xName: string | null; }

interface StartupDetail extends StartupListItem {
    xFollowerCount: number | null; isMerchantOfRecord: boolean;
    techStack: TechStackItem[]; cofounders: Cofounder[];
}

interface PaginatedResponse<T> {
    data: T[]; meta: { total: number; page: number; limit: number; hasMore: boolean; };
}

interface SingleResponse<T> { data: T; }

// ── Formatters ─────────────────────────────────────────────────────────────────

function formatStartupListItem(s: StartupListItem): string {
    const lines: string[] = [`## ${s.name}`, `Slug: ${s.slug}`];
    if (s.description) lines.push(`Description: ${s.description}`);
    if (s.website) lines.push(`Website: ${s.website}`);
    if (s.category) lines.push(`Category: ${s.category}`);
    if (s.country) lines.push(`Country: ${s.country}`);
    lines.push(`Revenue (30d): ${centsToUsd(s.revenue.last30Days)}`);
    lines.push(`MRR: ${centsToUsd(s.revenue.mrr)}`);
    lines.push(`Total Revenue: ${centsToUsd(s.revenue.total)}`);
    lines.push(`Customers: ${s.customers.toLocaleString()}`);
    lines.push(`Active Subscriptions: ${s.activeSubscriptions.toLocaleString()}`);
    lines.push(`Payment Provider: ${s.paymentProvider}`);
    if (s.growth30d !== null) lines.push(`Growth (30d): ${s.growth30d}%`);
    if (s.profitMarginLast30Days !== null) lines.push(`Profit Margin (30d): ${s.profitMarginLast30Days}%`);
    if (s.onSale) {
        lines.push(`🏷️ FOR SALE`);
        if (s.askingPrice !== null) lines.push(`Asking Price: ${centsToUsd(s.askingPrice)}`);
        if (s.multiple !== null) lines.push(`Revenue Multiple: ${s.multiple.toFixed(2)}x`);
    }
    if (s.xHandle) lines.push(`X/Twitter: @${s.xHandle}`);
    if (s.targetAudience) lines.push(`Audience: ${s.targetAudience}`);
    return lines.join("\n");
}

function formatStartupDetail(s: StartupDetail): string {
    const lines: string[] = [`# ${s.name}`];
    if (s.description) lines.push(`\n${s.description}`);
    if (s.website) lines.push(`\nWebsite: ${s.website}`);
    if (s.category) lines.push(`Category: ${s.category}`);
    if (s.country) lines.push(`Country: ${s.country}`);
    if (s.foundedDate) lines.push(`Founded: ${s.foundedDate.split("T")[0]}`);
    lines.push(`\n### Revenue`);
    lines.push(`- Last 30 Days: ${centsToUsd(s.revenue.last30Days)}`);
    lines.push(`- MRR: ${centsToUsd(s.revenue.mrr)}`);
    lines.push(`- All-Time Total: ${centsToUsd(s.revenue.total)}`);
    lines.push(`\n### Metrics`);
    lines.push(`- Customers: ${s.customers.toLocaleString()}`);
    lines.push(`- Active Subscriptions: ${s.activeSubscriptions.toLocaleString()}`);
    lines.push(`- Payment Provider: ${s.paymentProvider}`);
    if (s.growth30d !== null) lines.push(`- Growth (30d): ${s.growth30d}%`);
    if (s.profitMarginLast30Days !== null) lines.push(`- Profit Margin (30d): ${s.profitMarginLast30Days}%`);
    if (s.targetAudience) lines.push(`- Target Audience: ${s.targetAudience}`);
    lines.push(`- Merchant of Record: ${s.isMerchantOfRecord ? "Yes" : "No"}`);
    if (s.onSale) {
        lines.push(`\n### 🏷️ For Sale`);
        if (s.askingPrice !== null) lines.push(`- Asking Price: ${centsToUsd(s.askingPrice)}`);
        if (s.multiple !== null) lines.push(`- Revenue Multiple: ${s.multiple.toFixed(2)}x`);
        if (s.firstListedForSaleAt) lines.push(`- Listed: ${s.firstListedForSaleAt.split("T")[0]}`);
    }
    if (s.techStack.length > 0) {
        lines.push(`\n### Tech Stack`);
        for (const tech of s.techStack) lines.push(`- ${tech.slug} (${tech.category})`);
    }
    if (s.cofounders.length > 0) {
        lines.push(`\n### Cofounders`);
        for (const cf of s.cofounders) lines.push(`- ${cf.xName ?? cf.xHandle} (@${cf.xHandle})`);
    }
    if (s.xHandle) lines.push(`\nX/Twitter: @${s.xHandle}`);
    if (s.xFollowerCount !== null) lines.push(`X Followers: ${s.xFollowerCount.toLocaleString()}`);
    return lines.join("\n");
}

// ── Enums ──────────────────────────────────────────────────────────────────────

const CATEGORIES = [
    "ai", "saas", "developer-tools", "fintech", "marketing", "ecommerce",
    "productivity", "design-tools", "no-code", "analytics", "crypto-web3",
    "education", "health-fitness", "social-media", "content-creation", "sales",
    "customer-support", "recruiting", "real-estate", "travel", "legal",
    "security", "iot-hardware", "green-tech", "entertainment", "games",
    "community", "news-magazines", "utilities", "marketplace", "mobile-apps",
] as const;

const SORT_OPTIONS = [
    "revenue-desc", "revenue-asc", "price-desc", "price-asc",
    "multiple-asc", "multiple-desc", "growth-desc", "growth-asc",
    "listed-desc", "listed-asc", "best-deal",
] as const;

// ── Tool Registration ──────────────────────────────────────────────────────────

function registerTools(srv: McpServer) {
    srv.registerTool("list_startups", {
        description: "List startups on TrustMRR with verified revenue data. Supports filtering by sale status, category, revenue range, MRR range, growth range, price range, and founder. Returns paginated results.",
        inputSchema: {
            page: z.number().int().min(1).default(1).describe("Page number (starts at 1)"),
            limit: z.number().int().min(1).max(50).default(10).describe("Results per page (max 50)"),
            sort: z.enum(SORT_OPTIONS).optional().describe("Sort order. Default: revenue-desc"),
            onSale: z.boolean().optional().describe("Filter: true = only for-sale startups, false = only not-for-sale"),
            category: z.enum(CATEGORIES).optional().describe("Filter by startup category"),
            xHandle: z.string().optional().describe("Filter by founder X/Twitter handle (without @)"),
            minRevenue: z.number().optional().describe("Min last-30-day revenue in USD cents (e.g. 10000 = $100)"),
            maxRevenue: z.number().optional().describe("Max last-30-day revenue in USD cents"),
            minMrr: z.number().optional().describe("Min MRR in USD cents"),
            maxMrr: z.number().optional().describe("Max MRR in USD cents"),
            minGrowth: z.number().optional().describe("Min 30d growth as decimal (e.g. 0.1 = 10%)"),
            maxGrowth: z.number().optional().describe("Max 30d growth as decimal"),
            minPrice: z.number().optional().describe("Min asking price in USD cents"),
            maxPrice: z.number().optional().describe("Max asking price in USD cents"),
        },
    }, async (args) => {
        const params: Record<string, string> = { page: String(args.page), limit: String(args.limit) };
        if (args.sort) params.sort = args.sort;
        if (args.onSale !== undefined) params.onSale = String(args.onSale);
        if (args.category) params.category = args.category;
        if (args.xHandle) params.xHandle = args.xHandle;
        if (args.minRevenue !== undefined) params.minRevenue = String(args.minRevenue);
        if (args.maxRevenue !== undefined) params.maxRevenue = String(args.maxRevenue);
        if (args.minMrr !== undefined) params.minMrr = String(args.minMrr);
        if (args.maxMrr !== undefined) params.maxMrr = String(args.maxMrr);
        if (args.minGrowth !== undefined) params.minGrowth = String(args.minGrowth);
        if (args.maxGrowth !== undefined) params.maxGrowth = String(args.maxGrowth);
        if (args.minPrice !== undefined) params.minPrice = String(args.minPrice);
        if (args.maxPrice !== undefined) params.maxPrice = String(args.maxPrice);
        try {
            const result = await apiRequest<PaginatedResponse<StartupListItem>>("/startups", params);
            const formatted = result.data.map(formatStartupListItem).join("\n\n---\n\n");
            const meta = `\n\n📊 Page ${result.meta.page} of ${Math.ceil(result.meta.total / result.meta.limit)} (${result.meta.total} total)${result.meta.hasMore ? " — more results available" : ""}`;
            return { content: [{ type: "text" as const, text: formatted + meta }] };
        } catch (error) {
            return { content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }] };
        }
    });

    srv.registerTool("get_startup", {
        description: "Get full details for a single startup on TrustMRR by its slug. Returns tech stack, cofounders, full description, revenue, and all metrics.",
        inputSchema: { slug: z.string().describe("The startup's URL-friendly identifier (get this from list_startups)") },
    }, async ({ slug }) => {
        try {
            const result = await apiRequest<SingleResponse<StartupDetail>>(`/startups/${encodeURIComponent(slug)}`);
            return { content: [{ type: "text" as const, text: formatStartupDetail(result.data) }] };
        } catch (error) {
            return { content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }] };
        }
    });

    srv.registerTool("search_startups_by_founder", {
        description: "Find all startups by a specific founder using their X/Twitter handle. Returns a list of verified startups.",
        inputSchema: { xHandle: z.string().describe("Founder's X/Twitter handle (without the @ symbol)") },
    }, async ({ xHandle }) => {
        try {
            const result = await apiRequest<PaginatedResponse<StartupListItem>>("/startups", { xHandle, limit: "50" });
            if (result.data.length === 0) return { content: [{ type: "text" as const, text: `No startups found for @${xHandle}` }] };
            const formatted = result.data.map(formatStartupListItem).join("\n\n---\n\n");
            return { content: [{ type: "text" as const, text: `Startups by @${xHandle}:\n\n${formatted}` }] };
        } catch (error) {
            return { content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }] };
        }
    });

    srv.registerTool("find_deals", {
        description: "Find the best acquisition deals on TrustMRR — startups currently for sale, sorted by best deal (lowest revenue multiple). Optionally filter by category, max price, or revenue range.",
        inputSchema: {
            limit: z.number().int().min(1).max(50).default(10).describe("Number of deals to return (max 50)"),
            category: z.enum(CATEGORIES).optional().describe("Filter by startup category"),
            maxPrice: z.number().optional().describe("Maximum asking price in USD cents (e.g. 1000000 = $10,000)"),
            minRevenue: z.number().optional().describe("Minimum last-30-day revenue in USD cents"),
        },
    }, async (args) => {
        const params: Record<string, string> = { onSale: "true", sort: "best-deal", limit: String(args.limit) };
        if (args.category) params.category = args.category;
        if (args.maxPrice !== undefined) params.maxPrice = String(args.maxPrice);
        if (args.minRevenue !== undefined) params.minRevenue = String(args.minRevenue);
        try {
            const result = await apiRequest<PaginatedResponse<StartupListItem>>("/startups", params);
            if (result.data.length === 0) return { content: [{ type: "text" as const, text: "No deals found matching your criteria." }] };
            const formatted = result.data.map(formatStartupListItem).join("\n\n---\n\n");
            return { content: [{ type: "text" as const, text: `🏷️ Best Deals (${result.meta.total} total):\n\n${formatted}` }] };
        } catch (error) {
            return { content: [{ type: "text" as const, text: `Error: ${error instanceof Error ? error.message : String(error)}` }] };
        }
    });
}

// ── Transport: stdio or HTTP ───────────────────────────────────────────────────

const isHttpMode = process.argv.includes("--http") || !!process.env.PORT;

async function startStdio() {
    const server = new McpServer({ name: "trustmrr", version: "1.0.0" });
    registerTools(server);
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error("TrustMRR MCP Server running on stdio");
}

async function startHttp() {
    const app = express();
    app.use(express.json());

    const transports = new Map<string, StreamableHTTPServerTransport>();

    // Root route for visibility
    app.get("/", (_req, res) => {
        res.send(`
      <h1>TrustMRR MCP Server</h1>
      <p>Status: 🟢 Running</p>
      <p>This is a Model Context Protocol server. To use it, connect via an MCP-compatible client like Claude Desktop, Cursor, or Claude Code.</p>
      <p>Endpoint: <code>/mcp</code></p>
      <p>Documentation: <a href="https://github.com/bartlomiejgolebiowski/trustmrr-mcp">GitHub</a></p>
    `);
    });

    // Health check
    app.get("/health", (_req, res) => {
        res.json({ status: "ok", server: "trustmrr-mcp" });
    });

    // Handle MCP requests (POST and GET for SSE)
    app.all("/mcp", async (req, res) => {
        // Extract API key from Authorization header
        const authHeader = req.headers.authorization;
        if (authHeader?.startsWith("Bearer ")) {
            process.env.TRUSTMRR_API_KEY = authHeader.slice(7);
        }

        const sessionId = req.headers["mcp-session-id"] as string | undefined;

        if (sessionId && transports.has(sessionId)) {
            const transport = transports.get(sessionId)!;
            await transport.handleRequest(req, res, req.body);
            return;
        }

        if (req.method === "GET") {
            res.status(400).json({
                error: "No active session",
                message: "MCP HTTP transport requires a POST request to initialize a session. Direct browser access is not supported."
            });
            return;
        }

        if (req.method === "DELETE" && sessionId) {
            res.status(400).json({ error: "No active session" });
            return;
        }

        // New session
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => crypto.randomUUID(),
        });

        transport.onclose = () => {
            if (transport.sessionId) transports.delete(transport.sessionId);
        };

        const mcpServer = new McpServer({ name: "trustmrr", version: "1.0.0" });
        registerTools(mcpServer);
        await mcpServer.connect(transport);

        if (transport.sessionId) transports.set(transport.sessionId, transport);
        await transport.handleRequest(req, res, req.body);
    });

    const port = parseInt(process.env.PORT || "3000", 10);
    app.listen(port, () => {
        console.error(`TrustMRR MCP Server running on http://0.0.0.0:${port}/mcp`);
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
