import { evaluateCapitalTrade, MULTIHOPPER_CORE_PROGRAM_ID } from "./capital-policy";
import { inspectSolanaMint, type RpcFetch } from "./token-guard";

export function resolveMultiHopperBaseUrl(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (trimmed.startsWith("mh_test_")) return "https://devnet.multihopper.com";
  if (trimmed.startsWith("mh_live_")) return "https://multihopper.com";
  throw new Error("Invalid MultiHopper API key prefix: expected mh_test_ or mh_live_.");
}

export interface MultiHopperPlanInput {
  apiKey: string;
  tokenMint: string;
  tokenSymbol: string;
  tokenDecimals: number;
  amountRaw: string;
  amountTokens: string;
  sourceOwner: string;
  recipientWallet: string;
  vaultNavUsdc: number;
  hops?: number;
  arrivalSeconds?: number;
  externalId?: string;
  maxPositionBps?: number;
  solanaRpcUrl?: string;
}

export interface MultiHopperPlanResult {
  allowed: boolean;
  environment: "devnet" | "mainnet";
  blockReasons: string[];
  transferId: number | null;
  status: string | null;
  usdEquivalent: number | null;
  percentFeeBps: number | null;
  totalFlatFeeLamports: number | null;
  integratorRevShareUsd: number | null;
}

export async function planGuardedMultiHopperTransfer(
  input: MultiHopperPlanInput,
  fetchFn: RpcFetch = fetch
): Promise<MultiHopperPlanResult> {
  const baseUrl = resolveMultiHopperBaseUrl(input.apiKey);
  const environment = baseUrl.includes("devnet") ? "devnet" : "mainnet";
  const src = input.sourceOwner.trim();
  const dst = input.recipientWallet.trim();

  if (!src || !dst || src === dst) {
    return {
      allowed: false,
      environment,
      blockReasons: ["Self-transfer / circular route blocked: sourceOwner must differ from recipientWallet."],
      transferId: null,
      status: null,
      usdEquivalent: null,
      percentFeeBps: null,
      totalFlatFeeLamports: null,
      integratorRevShareUsd: null,
    };
  }

  const rpcUrl =
    input.solanaRpcUrl ??
    (environment === "devnet"
      ? "https://api.devnet.solana.com"
      : "https://api.mainnet-beta.solana.com");

  const mintReport = await inspectSolanaMint(input.tokenMint, rpcUrl, fetchFn);
  if (mintReport.verdict === "BLOCK" || mintReport.verdict === "UNKNOWN") {
    return {
      allowed: false,
      environment,
      blockReasons: [`Token mint rejected (${mintReport.verdict}): ${mintReport.reasons.join("; ")}`],
      transferId: null,
      status: null,
      usdEquivalent: null,
      percentFeeBps: null,
      totalFlatFeeLamports: null,
      integratorRevShareUsd: null,
    };
  }

  const hops = input.hops ?? 5;
  const estRes = await fetchFn(`${baseUrl}/api/v1/transfers/estimate`, {
    method: "POST",
    headers: {
      "x-api-key": input.apiKey.trim(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tokenMint: input.tokenMint.trim(),
      amountRaw: input.amountRaw,
      tokenDecimals: input.tokenDecimals,
      hops,
    }),
  });

  if (!estRes.ok) {
    return {
      allowed: false,
      environment,
      blockReasons: [`MultiHopper /estimate returned HTTP ${estRes.status}.`],
      transferId: null,
      status: null,
      usdEquivalent: null,
      percentFeeBps: null,
      totalFlatFeeLamports: null,
      integratorRevShareUsd: null,
    };
  }

  const est = (await estRes.json()) as {
    percentFeeBps?: number;
    totalFlatFeeLamports?: number;
    usdEquivalent?: number;
  };
  const usdEq = Number(est.usdEquivalent ?? 0);

  const policy = evaluateCapitalTrade({
    vaultNavUsdc: input.vaultNavUsdc,
    tradeAmountUsdc: Math.max(0.01, usdEq),
    slippageBps: 0,
    priceImpactPct: 0,
    routeHops: hops,
    maxRouteHops: 20,
    maxPositionBps: input.maxPositionBps ?? 1000,
    programIds: [MULTIHOPPER_CORE_PROGRAM_ID],
  });

  if (!policy.allowed) {
    return {
      allowed: false,
      environment,
      blockReasons: policy.violations,
      transferId: null,
      status: null,
      usdEquivalent: usdEq,
      percentFeeBps: est.percentFeeBps ?? null,
      totalFlatFeeLamports: est.totalFlatFeeLamports ?? null,
      integratorRevShareUsd: null,
    };
  }

  const createRes = await fetchFn(`${baseUrl}/api/v1/transfers`, {
    method: "POST",
    headers: {
      "x-api-key": input.apiKey.trim(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      tokenMint: input.tokenMint.trim(),
      amountRaw: input.amountRaw,
      amountTokens: input.amountTokens,
      tokenDecimals: input.tokenDecimals,
      tokenSymbol: input.tokenSymbol,
      sourceOwner: src,
      recipientWallet: dst,
      hops,
      arrivalSeconds: input.arrivalSeconds ?? 300,
      externalId: input.externalId ?? `guard-${Date.now()}`,
    }),
  });

  if (!createRes.ok) {
    return {
      allowed: false,
      environment,
      blockReasons: [`MultiHopper POST /transfers returned HTTP ${createRes.status}.`],
      transferId: null,
      status: null,
      usdEquivalent: usdEq,
      percentFeeBps: est.percentFeeBps ?? null,
      totalFlatFeeLamports: est.totalFlatFeeLamports ?? null,
      integratorRevShareUsd: null,
    };
  }

  const created = (await createRes.json()) as { id?: number; status?: string };
  const feeBps = Number(est.percentFeeBps ?? 50);
  // Integrator earns 50% of percentage fee (0.25% on standard 50 bps transfer)
  const integratorRevShareUsd = Math.floor(usdEq * (feeBps / 10_000) * 0.5 * 10_000) / 10_000;

  return {
    allowed: true,
    environment,
    blockReasons: [],
    transferId: created.id ?? null,
    status: created.status ?? "awaiting_signature",
    usdEquivalent: usdEq,
    percentFeeBps: feeBps,
    totalFlatFeeLamports: est.totalFlatFeeLamports ?? null,
    integratorRevShareUsd,
  };
}

export interface PreparedTxsBundle {
  keeperFundingTx?: string | null;
  routeInitTxs?: Array<{ base64: string }> | null;
  orchestratorInitTx?: string | null;
  sessionInitTxs?: string[] | null;
  recentBlockhash: string;
  lastValidBlockHeight: number;
}

export interface BroadcastStep {
  order: number;
  kind:
    | "SIGN_AND_SEND_V0_KEEPER_FUNDING"
    | "CONFIRM_BROADCAST_CHECKPOINT_1"
    | "SIGN_AND_SEND_V0_ROUTE_INIT"
    | "SIGN_AND_SEND_LEGACY_ORCHESTRATOR"
    | "SIGN_AND_SEND_V0_SESSION_INIT"
    | "CONFIRM_BROADCAST_FINAL";
  txFormat: "v0_preserve_partial_sigs" | "legacy_partial_sign" | "rest_checkpoint";
  payloadCount: number;
}

export function buildOrderedBroadcastPlan(
  prepared: PreparedTxsBundle,
  currentBlockHeight: number
): {
  expired: boolean;
  remainingBlocks: number;
  steps: BroadcastStep[];
} {
  const remainingBlocks = prepared.lastValidBlockHeight - currentBlockHeight;
  if (remainingBlocks <= 0) {
    return { expired: true, remainingBlocks, steps: [] };
  }

  const steps: BroadcastStep[] = [];
  let seq = 1;

  if (prepared.keeperFundingTx) {
    steps.push({
      order: seq++,
      kind: "SIGN_AND_SEND_V0_KEEPER_FUNDING",
      txFormat: "v0_preserve_partial_sigs",
      payloadCount: 1,
    });
    steps.push({
      order: seq++,
      kind: "CONFIRM_BROADCAST_CHECKPOINT_1",
      txFormat: "rest_checkpoint",
      payloadCount: 1,
    });
  }

  let hasPhase2Txs = false;
  if (prepared.routeInitTxs && prepared.routeInitTxs.length > 0) {
    hasPhase2Txs = true;
    steps.push({
      order: seq++,
      kind: "SIGN_AND_SEND_V0_ROUTE_INIT",
      txFormat: "v0_preserve_partial_sigs",
      payloadCount: prepared.routeInitTxs.length,
    });
  }
  if (prepared.orchestratorInitTx) {
    hasPhase2Txs = true;
    steps.push({
      order: seq++,
      kind: "SIGN_AND_SEND_LEGACY_ORCHESTRATOR",
      txFormat: "legacy_partial_sign",
      payloadCount: 1,
    });
  }
  if (prepared.sessionInitTxs && prepared.sessionInitTxs.length > 0) {
    hasPhase2Txs = true;
    steps.push({
      order: seq++,
      kind: "SIGN_AND_SEND_V0_SESSION_INIT",
      txFormat: "v0_preserve_partial_sigs",
      payloadCount: prepared.sessionInitTxs.length,
    });
  }

  if (hasPhase2Txs) {
    steps.push({
      order: seq++,
      kind: "CONFIRM_BROADCAST_FINAL",
      txFormat: "rest_checkpoint",
      payloadCount: 1,
    });
  }

  return { expired: false, remainingBlocks, steps };
}
