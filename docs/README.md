# SCRY documentation

Start with the [root README](../README.md), then [architecture](architecture/ARCHITECTURE.md) (modules, boundaries, data flows, stack), then the module notes below.

| Doc | What it is |
| --- | --- |
| [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md) | System overview: modules, boundaries, flows, stack, enforced rules, index of decisions |
| [architecture/adr/](architecture/adr/) | Architecture decision records (ADR-0001 to ADR-0026) |
| [architecture/contracts/](architecture/contracts/README.md) | Where the API and type contracts between modules live |
| [modules/](modules/) | One note per module or topic: purpose, public API, guarantees, tests (`mobile.md`, `native.md`, `shared.md`, `guard.md`, `server*.md`, `drill.md`, `infra.md`) |
| [RUN_SERVER.md](RUN_SERVER.md) | Running your own server: configuration, keys, health checks, deploy; how to verify a receipt |
| [spikes/](spikes/) | Early feasibility spikes (results below) |
| [design/v2/](design/v2/README.md) | Screen mockups (HTML, with PNG previews in `png/`) |
| [screenshots/](screenshots/) | App screenshots |

## Spike results

- [S4](spikes/S4.md): live CoinGecko API facts: 146 REST calls, WebSocket cost of 0.1 credit per message, the limits we hit. This is the evidence for how CoinGecko data is used.
- [S5](spikes/S5.md): a CPI sell from a PDA delegate, proven on DAMM v2 and PumpSwap.
