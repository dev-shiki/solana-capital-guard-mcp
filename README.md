# solana-capital-guard-mcp

Model Context Protocol (MCP) stdio server for pre-trade token mint inspection and vault sizing checks on Solana.

Autonomous trading agents calling DEX aggregators without checking SPL Token-2022 mint extensions can get trapped by `permanentDelegate` seizures, `nonTransferable` soulbound tokens, frozen default account states, or high `transferFeeConfig` basis-point taxes. This server queries `getAccountInfo` (`jsonParsed`) on Solana RPC and checks swap parameters before an agent signs a transaction.

## Tools

`inspect_solana_mint` checks an SPL Token (`Tokenkeg...`) or Token-2022 (`TokenzQd...`) mint address and returns `SAFE`, `CAUTION`, `BLOCK`, or `UNKNOWN` (0-100 risk score) across:
- `permanentDelegate` (allows delegate to burn or transfer tokens from any holder ATA)
- `nonTransferable` (blocks outbound transfers after purchase)
- `defaultAccountState` set to `frozen`
- `transferFeeConfig` above 500 bps (5%)
- `transferHook` third-party CPI programs
- Active `freezeAuthority` and `mintAuthority`

`evaluate_capital_trade` checks trade size against floor-rounded vault NAV limits (`maxPositionBps`), `slippageBps`, `priceImpactPct`, hop count, and an allowlist of audited Solana router program IDs (Jupiter v6, Orca Whirlpools, Raydium CLMM, Raydium AMM v4, Meteora DLMM).

## Usage

```bash
bun test
bun run mcp
```

MCP client configuration:

```json
{
  "mcpServers": {
    "solana-capital-guard": {
      "command": "bun",
      "args": ["run", "src/mcp.ts"]
    }
  }
}
```

## License

MIT
