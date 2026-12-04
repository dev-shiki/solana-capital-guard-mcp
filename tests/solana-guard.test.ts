import { describe, expect, test } from "bun:test";
import {
  assertSafeHttpsRpcUrl,
  inspectSolanaMint,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from "../src/token-guard";
import { evaluateCapitalTrade, MULTIHOPPER_CORE_PROGRAM_ID } from "../src/capital-policy";
import {
  buildOrderedBroadcastPlan,
  planGuardedMultiHopperTransfer,
  resolveMultiHopperBaseUrl,
} from "../src/multihopper";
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

  test("blocks SSRF to plaintext HTTP, loopback, RFC1918, and cloud metadata IPs and rejects non-Base58 mints", async () => {
    expect(() => assertSafeHttpsRpcUrl("http://api.mainnet-beta.solana.com")).toThrow("HTTPS");
    expect(() => assertSafeHttpsRpcUrl("https://127.0.0.1:8899")).toThrow("forbidden");
    expect(() => assertSafeHttpsRpcUrl("https://169.254.169.254/latest/meta-data")).toThrow("forbidden");
    expect(() => assertSafeHttpsRpcUrl("https://172.20.0.5/rpc")).toThrow("forbidden");
    expect(() => assertSafeHttpsRpcUrl("https://localhost:8899")).toThrow("forbidden");

    const badMint = await inspectSolanaMint("not-a-valid-base58-mint-0OIl!");
    expect(badMint.verdict).toBe("UNKNOWN");
    expect(badMint.flags).toContain("MALFORMED_MINT_ADDRESS");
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
      programIds: [MULTIHOPPER_CORE_PROGRAM_ID],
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
});

describe("3. MultiHopper Agentic Routing & 2-Phase Broadcast Safety", () => {
  test("isolates mh_test_ devnet vs mh_live_ mainnet environments strictly", () => {
    expect(resolveMultiHopperBaseUrl("mh_test_demo123")).toBe("https://devnet.multihopper.com");
    expect(resolveMultiHopperBaseUrl("mh_live_prod456")).toBe("https://multihopper.com");
    expect(() => resolveMultiHopperBaseUrl("invalid_key")).toThrow();
  });

  test("blocks circular self-transfers and creates guarded transfer quote when safe", async () => {
    const selfAttempt = await planGuardedMultiHopperTransfer({
      apiKey: "mh_test_demo123",
      tokenMint: "So11111111111111111111111111111111111111112",
      tokenSymbol: "SOL",
      tokenDecimals: 9,
      amountRaw: "100000000",
      amountTokens: "0.1",
      sourceOwner: "CqwZWallet111111111111111111111111111111111",
      recipientWallet: "CqwZWallet111111111111111111111111111111111",
      vaultNavUsdc: 500,
    });
    expect(selfAttempt.allowed).toBe(false);
    expect(selfAttempt.blockReasons[0]).toContain("Self-transfer");

    const mockFetch = async (url: string): Promise<Response> => {
      if (url.includes("solana.com")) {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: {
              value: {
                owner: TOKEN_PROGRAM_ID,
                data: { parsed: { info: { decimals: 9, mintAuthority: null, freezeAuthority: null } } },
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/transfers/estimate")) {
        return new Response(
          JSON.stringify({
            tier: "standard",
            percentFeeBps: 50,
            totalFlatFeeLamports: 42000,
            usdEquivalent: 20,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/transfers")) {
        return new Response(
          JSON.stringify({
            id: 42,
            status: "awaiting_signature",
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const okPlan = await planGuardedMultiHopperTransfer(
      {
        apiKey: "mh_test_demo123",
        tokenMint: "So11111111111111111111111111111111111111112",
        tokenSymbol: "SOL",
        tokenDecimals: 9,
        amountRaw: "100000000",
        amountTokens: "0.1",
        sourceOwner: "CqwZWallet111111111111111111111111111111111",
        recipientWallet: "MerchantWallet222222222222222222222222222222",
        vaultNavUsdc: 500,
        hops: 5,
      },
      mockFetch
    );

    expect(okPlan.allowed).toBe(true);
    expect(okPlan.transferId).toBe(42);
    expect(okPlan.integratorRevShareUsd).toBe(0.05); // 0.25% of $20 full-rate transfer
  });

  test("enforces keeperFundingTx first + double confirm-broadcast and skips null retry steps", () => {
    const plan = buildOrderedBroadcastPlan(
      {
        keeperFundingTx: "BASE64_KEEPER",
        routeInitTxs: [{ base64: "BASE64_ROUTE_1" }],
        orchestratorInitTx: "BASE64_ORCH_LEGACY",
        sessionInitTxs: null, // already confirmed on previous attempt
        recentBlockhash: "5eykt4",
        lastValidBlockHeight: 300_000_100,
      },
      300_000_000
    );

    expect(plan.expired).toBe(false);
    expect(plan.steps.map((s) => s.kind)).toEqual([
      "SIGN_AND_SEND_V0_KEEPER_FUNDING",
      "CONFIRM_BROADCAST_CHECKPOINT_1",
      "SIGN_AND_SEND_V0_ROUTE_INIT",
      "SIGN_AND_SEND_LEGACY_ORCHESTRATOR",
      "CONFIRM_BROADCAST_FINAL",
    ]);

    const expiredPlan = buildOrderedBroadcastPlan(
      {
        keeperFundingTx: "BASE64_KEEPER",
        recentBlockhash: "5eykt4",
        lastValidBlockHeight: 299_999_999,
      },
      300_000_000
    );
    expect(expiredPlan.expired).toBe(true);
  });

  test("serves all 4 tools over JSON-RPC 2.0 MCP cleanly", async () => {
    const toolsRes = await handleSolanaMcpLine(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
    );
    const parsed = JSON.parse(toolsRes!);
    expect(parsed.result.tools.length).toBe(4);
  });
});
