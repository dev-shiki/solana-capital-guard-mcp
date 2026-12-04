import { createInterface } from "node:readline";
import { evaluateCapitalTrade } from "./capital-policy";
import {
  buildOrderedBroadcastPlan,
  planGuardedMultiHopperTransfer,
  type PreparedTxsBundle,
} from "./multihopper";
import { inspectSolanaMint } from "./token-guard";

const TOOLS = [
  {
    name: "inspect_solana_mint",
    description:
      "Inspect an SPL Token or Token-2022 mint on Solana for PermanentDelegate, NonTransferable, excessive transfer fees, TransferHook CPI, and freeze/mint authorities.",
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
      "Enforce floor-rounded vault position sizing, slippage bps, price impact, hop count, and audited Solana router allowlists prior to signing a transaction.",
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
  {
    name: "plan_multihopper_transfer",
    description:
      "Screen token mint extensions, reject self/circular routes, enforce vault NAV limits, and quote a non-custodial MultiHopper transfer (devnet mh_test_ or mainnet mh_live_).",
    inputSchema: {
      type: "object",
      required: [
        "apiKey",
        "tokenMint",
        "tokenSymbol",
        "tokenDecimals",
        "amountRaw",
        "amountTokens",
        "sourceOwner",
        "recipientWallet",
        "vaultNavUsdc",
      ],
      properties: {
        apiKey: { type: "string" },
        tokenMint: { type: "string" },
        tokenSymbol: { type: "string" },
        tokenDecimals: { type: "number" },
        amountRaw: { type: "string" },
        amountTokens: { type: "string" },
        sourceOwner: { type: "string" },
        recipientWallet: { type: "string" },
        vaultNavUsdc: { type: "number" },
        hops: { type: "number" },
        arrivalSeconds: { type: "number" },
      },
    },
  },
  {
    name: "build_multihopper_broadcast_plan",
    description:
      "Validate lastValidBlockHeight and generate the strict 2-phase client signing sequence (keeperFundingTx checkpoint first, then route/orchestrator/session txs) without exposing private keys.",
    inputSchema: {
      type: "object",
      required: ["preparedTxsJson", "currentBlockHeight"],
      properties: {
        preparedTxsJson: { type: "string" },
        currentBlockHeight: { type: "number" },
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
        serverInfo: { name: "solana-capital-guard-mcp", version: "0.2.0" },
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
    try {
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
      } else if (name === "plan_multihopper_transfer") {
        out = await planGuardedMultiHopperTransfer({
          apiKey: String(args.apiKey ?? ""),
          tokenMint: String(args.tokenMint ?? ""),
          tokenSymbol: String(args.tokenSymbol ?? "SOL"),
          tokenDecimals: Number(args.tokenDecimals ?? 9),
          amountRaw: String(args.amountRaw ?? "0"),
          amountTokens: String(args.amountTokens ?? "0"),
          sourceOwner: String(args.sourceOwner ?? ""),
          recipientWallet: String(args.recipientWallet ?? ""),
          vaultNavUsdc: Number(args.vaultNavUsdc ?? 0),
          hops: args.hops ? Number(args.hops) : undefined,
          arrivalSeconds: args.arrivalSeconds ? Number(args.arrivalSeconds) : undefined,
        });
      } else if (name === "build_multihopper_broadcast_plan") {
        const parsed = JSON.parse(String(args.preparedTxsJson ?? "{}")) as PreparedTxsBundle;
        out = buildOrderedBroadcastPlan(parsed, Number(args.currentBlockHeight ?? 0));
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
    } catch (err) {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
      });
    }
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
