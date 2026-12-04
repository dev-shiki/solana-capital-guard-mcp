import { createInterface } from "node:readline";
import { evaluateCapitalTrade } from "./capital-policy";
import { inspectSolanaMint } from "./token-guard";

const TOOLS = [
  {
    name: "inspect_solana_mint",
    description:
      "Inspect an SPL Token or Token-2022 mint on Solana for PermanentDelegate, NonTransferable, excessive transfer fees, TransferHook CPI, and freeze/mint authorities before autonomous agent execution.",
    inputSchema: {
      type: "object",
      required: ["mint"],
      properties: {
        mint: { type: "string" },
        rpcUrl: { type: "string" },
      },
    },
  },
  {
    name: "evaluate_capital_trade",
    description:
      "Enforce deterministic vault position sizing, slippage bps, price impact, hop count, and audited Solana router allowlists prior to signing a swap.",
    inputSchema: {
      type: "object",
      required: [
        "vaultNavUsdc",
        "tradeAmountUsdc",
        "slippageBps",
        "priceImpactPct",
        "routeHops",
        "programIds",
      ],
      properties: {
        vaultNavUsdc: { type: "number" },
        tradeAmountUsdc: { type: "number" },
        slippageBps: { type: "number" },
        priceImpactPct: { type: "number" },
        routeHops: { type: "number" },
        programIds: { type: "array", items: { type: "string" } },
      },
    },
  },
];

export async function handleSolanaMcpLine(rawLine: string): Promise<string | null> {
  let req: { jsonrpc: string; id?: unknown; method: string; params?: Record<string, unknown> };
  try {
    req = JSON.parse(rawLine.replace(/^\uFEFF/, "").trim());
  } catch {
    return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }

  if (req.method === "initialize") {
    return JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "solana-capital-guard-mcp", version: "0.1.0" },
      },
    });
  }
  if (req.method === "notifications/initialized") return null;
  if (req.method === "tools/list") {
    return JSON.stringify({ jsonrpc: "2.0", id: req.id, result: { tools: TOOLS } });
  }
  if (req.method === "tools/call") {
    const name = String(req.params?.name ?? "");
    const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
    let out: unknown;
    if (name === "inspect_solana_mint") {
      out = await inspectSolanaMint(
        String(args.mint ?? ""),
        args.rpcUrl ? String(args.rpcUrl) : undefined
      );
    } else if (name === "evaluate_capital_trade") {
      out = evaluateCapitalTrade({
        vaultNavUsdc: Number(args.vaultNavUsdc ?? 0),
        tradeAmountUsdc: Number(args.tradeAmountUsdc ?? 0),
        slippageBps: Number(args.slippageBps ?? 0),
        priceImpactPct: Number(args.priceImpactPct ?? 0),
        routeHops: Number(args.routeHops ?? 0),
        programIds: Array.isArray(args.programIds) ? args.programIds.map(String) : [],
      });
    } else {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      });
    }
    return JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] },
    });
  }
  return JSON.stringify({
    jsonrpc: "2.0",
    id: req.id ?? null,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  });
}

if (import.meta.main) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    const res = await handleSolanaMcpLine(line);
    if (res) process.stdout.write(`${res}\n`);
  });
}
