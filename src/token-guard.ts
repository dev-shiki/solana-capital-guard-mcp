export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM_ID = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const BASE58_MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export const CANONICAL_REGULATED_MINTS: Record<string, string> = {
  So11111111111111111111111111111111111111112: "Wrapped SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "Circle USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "Tether USDT",
  "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH": "Global Dollar USDG",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "PayPal PYUSD",
};

export type RpcFetch = (url: string, init?: RequestInit) => Promise<Response>;

export function assertSafeHttpsRpcUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid RPC URL format.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("RPC URL must use HTTPS.");
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    host === "[::1]" ||
    host === "0.0.0.0"
  ) {
    throw new Error("Private, loopback, or link-local RPC hosts are forbidden.");
  }
  return parsed.toString();
}

export interface MintRiskReport {
  mint: string;
  programId: string;
  verdict: "SAFE" | "CAUTION" | "BLOCK" | "UNKNOWN";
  riskScore: number;
  flags: string[];
  reasons: string[];
  decimals: number | null;
  mintAuthority: string | null;
  freezeAuthority: string | null;
}

interface ParsedMintResponse {
  result?: {
    value?: {
      owner?: string;
      data?: {
        parsed?: {
          info?: {
            decimals?: number;
            mintAuthority?: string | null;
            freezeAuthority?: string | null;
            extensions?: Array<{
              extension?: string;
              state?: Record<string, unknown>;
            }>;
          };
        };
      };
    } | null;
  };
}

export async function inspectSolanaMint(
  mintAddress: string,
  rpcUrl = "https://api.mainnet-beta.solana.com",
  fetchFn: RpcFetch = fetch
): Promise<MintRiskReport> {
  const cleanMint = mintAddress.trim();
  if (!BASE58_MINT_RE.test(cleanMint)) {
    return {
      mint: cleanMint,
      programId: "invalid",
      verdict: "UNKNOWN",
      riskScore: 80,
      flags: ["MALFORMED_MINT_ADDRESS"],
      reasons: ["Mint address is not a valid 32-44 character Base58 Solana public key."],
      decimals: null,
      mintAuthority: null,
      freezeAuthority: null,
    };
  }

  const safeRpcUrl = assertSafeHttpsRpcUrl(rpcUrl);

  const res = await fetchFn(safeRpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [cleanMint, { encoding: "jsonParsed", commitment: "confirmed" }],
    }),
  });

  if (!res.ok) {
    return {
      mint: cleanMint,
      programId: "unknown",
      verdict: "UNKNOWN",
      riskScore: 70,
      flags: ["RPC_UNAVAILABLE"],
      reasons: [`RPC returned HTTP ${res.status}; failing closed.`],
      decimals: null,
      mintAuthority: null,
      freezeAuthority: null,
    };
  }

  const payload = (await res.json()) as ParsedMintResponse;
  const val = payload.result?.value;
  const info = val?.data?.parsed?.info;
  const owner = val?.owner ?? "unknown";

  if (!val || !info || (owner !== TOKEN_PROGRAM_ID && owner !== TOKEN_2022_PROGRAM_ID)) {
    return {
      mint: cleanMint,
      programId: owner,
      verdict: "UNKNOWN",
      riskScore: 75,
      flags: ["INVALID_SPL_MINT"],
      reasons: ["Account does not exist or is not owned by SPL Token / Token-2022."],
      decimals: null,
      mintAuthority: null,
      freezeAuthority: null,
    };
  }

  let score = 0;
  const flags: string[] = [];
  const reasons: string[] = [];
  const canonicalLabel = CANONICAL_REGULATED_MINTS[cleanMint];

  if (info.freezeAuthority && !canonicalLabel) {
    score += 40;
    flags.push("ACTIVE_FREEZE_AUTHORITY");
    reasons.push(`Freeze authority active (${info.freezeAuthority}); issuer can freeze agent ATA.`);
  }

  if (info.mintAuthority && !canonicalLabel) {
    score += 25;
    flags.push("ACTIVE_MINT_AUTHORITY");
    reasons.push(`Mint authority active (${info.mintAuthority}); uncapped supply dilution risk.`);
  }

  for (const ext of info.extensions ?? []) {
    const kind = ext.extension ?? "";
    const state = ext.state ?? {};

    if (kind === "permanentDelegate" && state.delegate) {
      score += 80;
      flags.push("PERMANENT_DELEGATE");
      reasons.push(`Token-2022 PermanentDelegate (${String(state.delegate)}) can seize/burn tokens from any wallet.`);
    } else if (kind === "nonTransferable") {
      score += 75;
      flags.push("NON_TRANSFERABLE");
      reasons.push("Token-2022 NonTransferable extension active (honeypot: cannot sell).");
    } else if (kind === "defaultAccountState" && state.state === "frozen") {
      score += 55;
      flags.push("DEFAULT_ACCOUNT_STATE_FROZEN");
      reasons.push("New ATAs initialize in frozen state.");
    } else if (kind === "transferFeeConfig") {
      const newer = (state.newerTransferFee ?? state.olderTransferFee ?? {}) as {
        transferFeeBasisPoints?: number;
      };
      const bps = Number(newer.transferFeeBasisPoints ?? 0);
      if (bps > 500) {
        score += 65;
        flags.push("EXCESSIVE_TRANSFER_FEE");
        reasons.push(`Token-2022 transfer fee is ${bps} bps (${(bps / 100).toFixed(2)}%), exceeding 5% threshold.`);
      } else if (bps > 0) {
        score += 15;
        flags.push("NONZERO_TRANSFER_FEE");
        reasons.push(`Token-2022 transfer fee is ${bps} bps.`);
      }
    } else if (kind === "transferHook" && state.programId) {
      score += 25;
      flags.push("TRANSFER_HOOK_ACTIVE");
      reasons.push(`Arbitrary CPI TransferHook (${String(state.programId)}) executes on every transfer.`);
    }
  }

  const riskScore = Math.min(100, score);
  const verdict: MintRiskReport["verdict"] =
    riskScore >= 50 ? "BLOCK" : riskScore >= 20 ? "CAUTION" : "SAFE";

  return {
    mint: cleanMint,
    programId: owner,
    verdict,
    riskScore,
    flags,
    reasons,
    decimals: info.decimals ?? null,
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
  };
}
