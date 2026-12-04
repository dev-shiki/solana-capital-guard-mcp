# solana-capital-guard-mcp

Model Context Protocol (MCP) stdio server for pre-trade SPL Token-2022 mint inspection, vault sizing rules, and guarded non-custodial MultiHopper transfer planning on Solana.

Autonomous agents calling DEX aggregators or multi-hop routers without checking SPL Token-2022 mint extensions can get trapped by `permanentDelegate` seizures, `nonTransferable` soulbound tokens, frozen default account states, or high `transferFeeConfig` basis-point taxes. This server checks `getAccountInfo` (`jsonParsed`) on Solana RPC, enforces vault position sizing, and builds ordered 2-phase broadcast plans for MultiHopper transfers while keeping private keys strictly client-side.

## Tools

- `inspect_solana_mint`: Checks SPL Token (`Tokenkeg...`) and Token-2022 (`TokenzQd...`) mint extensions (`permanentDelegate`, `nonTransferable`, `defaultAccountState`, `transferFeeConfig`, `transferHook`, `freezeAuthority`, `mintAuthority`).
- `evaluate_capital_trade`: Checks trade size against floor-rounded vault NAV caps (`maxPositionBps`), `slippageBps`, `priceImpactPct`, hop count, and audited Solana program IDs (Jupiter v6, Orca Whirlpools, Raydium CLMM/AMM v4, Meteora DLMM, MultiHopper Core `3jLoS2...` and Orchestrator `4TPCmR...`).
- `plan_multihopper_transfer`: Isolates `mh_test_` (devnet) vs `mh_live_` (mainnet) endpoints, blocks circular self-transfers, runs `inspect_solana_mint` + `evaluate_capital_trade`, and quotes a MultiHopper route via `/api/v1/transfers/estimate` and `/api/v1/transfers`.
- `build_multihopper_broadcast_plan`: Verifies `lastValidBlockHeight` and enforces the 2-phase signing and `confirm-broadcast` sequence (`keeperFundingTx` checkpoint first, then `routeInitTxs`, `orchestratorInitTx`, and `sessionInitTxs`, skipping `null` groups on retry).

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
