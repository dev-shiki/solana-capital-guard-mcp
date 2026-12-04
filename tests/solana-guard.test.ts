import { describe, expect, test } from "bun:test";
import { inspectSolanaMint, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from "../src/token-guard";
import { evaluateCapitalTrade } from "../src/capital-policy";
import { handleSolanaMcpLine } from "../src/mcp";

describe("1. Solana SPL & Token-2022 Mint Rug Inspector", () => {
  test("blocks Token-2022 mint with PermanentDelegate and 25% transfer fee honeypot", async () => {
    const mockRpc = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            value: {
              owner: TOKEN_2022_PROGRAM_ID,
              data: {
                program: "spl-token-2022",
                parsed: {
                  type: "mint",
                  info: {
                    decimals: 6,
                    freezeAuthority: "EvilFreeze111111111111111111111111111111111",
                    mintAuthority: "EvilMint11111111111111111111111111111111111",
                    supply: "1000000000000",
                    extensions: [
                      {
                        extension: "permanentDelegate",
                        state: { delegate: "EvilDrain1111111111111111111111111111111111" },
                      },
                      {
                        extension: "transferFeeConfig",
                        state: {
                          newerTransferFee: { transferFeeBasisPoints: 2500, maximumFee: "999999999" },
                        },
                      },
                    ],
                  },
                },
              },
            },
          },
        }),
        { status: 200 }
      );

    const report = await inspectSolanaMint(
      "RugMint1111111111111111111111111111111111111",
      "https://api.mainnet-beta.solana.com",
      mockRpc
    );

    expect(report.verdict).toBe("BLOCK");
    expect(report.riskScore).toBe(100);
    expect(report.flags).toContain("PERMANENT_DELEGATE");
    expect(report.flags).toContain("EXCESSIVE_TRANSFER_FEE");
    expect(report.flags).toContain("ACTIVE_FREEZE_AUTHORITY");
  });

  test("approves canonical immutable SPL mint cleanly", async () => {
    const mockCleanRpc = async (): Promise<Response> =>
      new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          result: {
            value: {
              owner: TOKEN_PROGRAM_ID,
              data: {
                program: "spl-token",
                parsed: {
                  type: "mint",
                  info: {
                    decimals: 9,
                    freezeAuthority: null,
                    mintAuthority: null,
                    supply: "999999000000000000",
                  },
                },
              },
            },
          },
        }),
        { status: 200 }
      );

    const report = await inspectSolanaMint(
      "So11111111111111111111111111111111111111112",
      "https://api.mainnet-beta.solana.com",
      mockCleanRpc
    );
    expect(report.verdict).toBe("SAFE");
    expect(report.riskScore).toBe(0);
    expect(report.flags).toHaveLength(0);
  });
});

describe("2. Autonomous Capital Policy & MultiHopper Route Guard", () => {
  test("enforces conservative vault sizing, slippage bps, price impact, and program allowlist", () => {
    const safeTrade = evaluateCapitalTrade({
      vaultNavUsdc: 1000,
      tradeAmountUsdc: 80,
      slippageBps: 50,
      priceImpactPct: 0.35,
      routeHops: 2,
      programIds: ["JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4"],
    });
    expect(safeTrade.allowed).toBe(true);
    expect(safeTrade.maxAllowedUsdc).toBe(100);

    const recklessTrade = evaluateCapitalTrade({
      vaultNavUsdc: 1000,
      tradeAmountUsdc: 250,
      slippageBps: 350,
      priceImpactPct: 4.2,
      routeHops: 5,
      programIds: ["UnverifiedDex1111111111111111111111111111111"],
    });
    expect(recklessTrade.allowed).toBe(false);
    expect(recklessTrade.violations.length).toBeGreaterThanOrEqual(4);
  });

  test("serves tools over JSON-RPC 2.0 MCP cleanly", async () => {
    const toolsRes = await handleSolanaMcpLine(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    );
    const parsed = JSON.parse(toolsRes!);
    expect(parsed.result.tools.length).toBe(2);
  });
});
