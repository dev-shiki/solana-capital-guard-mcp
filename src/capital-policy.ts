export const MULTIHOPPER_CORE_PROGRAM_ID = "3jLoS2wbNgtKzieUUxwg6Xhdv6gbZkHDtPWA9ZAgspFh";
export const MULTIHOPPER_ORCHESTRATOR_PROGRAM_ID = "4TPCmR2uN3hDM1FbTsf7ZtFXwXGSz4u1Kxv5YHj6eruX";

// Canonical audited Solana DEX, aggregator, and programmable routing program IDs
export const AUDITED_SOLANA_ROUTERS = new Set<string>([
  "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", // Jupiter v6
  "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc", // Orca Whirlpools
  "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", // Raydium CLMM
  "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo", // Meteora DLMM
  "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8", // Raydium AMM v4
  MULTIHOPPER_CORE_PROGRAM_ID,
  MULTIHOPPER_ORCHESTRATOR_PROGRAM_ID,
]);

export interface CapitalTradeInput {
  vaultNavUsdc: number;
  tradeAmountUsdc: number;
  slippageBps: number;
  priceImpactPct: number;
  routeHops: number;
  programIds: string[];
  maxPositionBps?: number;
  maxSlippageBps?: number;
  maxPriceImpactPct?: number;
  maxRouteHops?: number;
}

export interface CapitalTradeVerdict {
  allowed: boolean;
  maxAllowedUsdc: number;
  violations: string[];
}

export function evaluateCapitalTrade(input: CapitalTradeInput): CapitalTradeVerdict {
  const maxPositionBps = input.maxPositionBps ?? 1000;
  const maxSlippageBps = input.maxSlippageBps ?? 100;
  const maxPriceImpactPct = input.maxPriceImpactPct ?? 1.5;
  const maxRouteHops = input.maxRouteHops ?? 3;

  // Floor to cents in favor of vault safety
  const maxAllowedUsdc = Math.floor(((input.vaultNavUsdc * maxPositionBps) / 10_000) * 100) / 100;
  const violations: string[] = [];

  if (input.vaultNavUsdc <= 0 || input.tradeAmountUsdc <= 0) {
    violations.push("Vault NAV and trade amount must be strictly positive.");
  }
  if (input.tradeAmountUsdc > maxAllowedUsdc) {
    violations.push(
      `Trade size $${input.tradeAmountUsdc} exceeds conservative vault cap $${maxAllowedUsdc} (${maxPositionBps} bps).`
    );
  }
  if (input.slippageBps > maxSlippageBps) {
    violations.push(`Slippage ${input.slippageBps} bps exceeds max ${maxSlippageBps} bps.`);
  }
  if (input.priceImpactPct > maxPriceImpactPct) {
    violations.push(`Price impact ${input.priceImpactPct}% exceeds max ${maxPriceImpactPct}%.`);
  }
  if (input.routeHops > maxRouteHops) {
    violations.push(`Route hop count ${input.routeHops} exceeds max ${maxRouteHops} hops.`);
  }

  for (const pid of input.programIds) {
    if (!AUDITED_SOLANA_ROUTERS.has(pid)) {
      violations.push(`Unverified Solana program in route: ${pid}`);
    }
  }

  return {
    allowed: violations.length === 0,
    maxAllowedUsdc,
    violations,
  };
}
