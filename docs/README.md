# SCRY documentation

Start with the [root README](../README.md), then [architecture](architecture/ARCHITECTURE.md) (modules, boundaries, data flows, stack), then the module notes below.

Working documents (specification, ADRs, invariants) are in Russian; the judge-facing docs are in English. The project was built with an agent workflow, and its process docs (`state/`) are in Russian too.

| Doc | What it is | Language |
| --- | --- | --- |
| [architecture/ARCHITECTURE.md](architecture/ARCHITECTURE.md) | System overview: modules, boundaries, flows, stack | EN |
| [RUN_SERVER.md](RUN_SERVER.md) | Running your own server: configuration, keys, health checks, deploy; how to verify a receipt | EN |
| [modules/](modules/) | One note per module or topic: purpose, public API, guarantees, tests (`mobile.md`, `native.md`, `shared.md`, `guard.md`, `server*.md`, `drill.md`, `infra.md`) | EN |
| [architecture/contracts/](architecture/contracts/README.md) | Where the API and type contracts between modules live | EN |
| [architecture/adr/](architecture/adr/) | Architecture decision records | RU |
| [architecture/INVARIANTS.md](architecture/INVARIANTS.md) | Rules the project enforces, each with a machine check | RU |
| [spec/SPEC.md](spec/SPEC.md), [spec/sources/](spec/sources/) | The original specification and its source material, unchanged | RU (sources: PRD RU; track rules and CoinGecko references EN) |
| [spec/BRIEF.md](spec/BRIEF.md), [INDEX.md](spec/INDEX.md), [ASSUMPTIONS.md](spec/ASSUMPTIONS.md), [ACCEPTANCE.md](spec/ACCEPTANCE.md) | Working docs: spec digest, section map, assumptions, acceptance scenarios | RU |
| [spikes/](spikes/) | Early feasibility spikes (results below) | RU |
| [design/v2/](design/v2/README.md) | Screen mockups (HTML, with PNG previews in `png/`) | RU (README); mockups EN |
| [screenshots/](screenshots/) | App screenshots | n/a |
| [state/](state/) | Agent process log: milestones, journal, per-machine state | RU |
| [TEAMMATE.md](TEAMMATE.md) | Onboarding notes for a teammate joining the agent workflow | RU |

## Spike results

- [S4](spikes/S4.md): live CoinGecko API facts: 146 REST calls, WebSocket cost of 0.1 credit per message, the limits we hit. This is the evidence for how CoinGecko data is used.
- [S1](spikes/S1.md): Mobile Wallet Adapter connect and sign-and-send work from a translucent overlay activity.
- [S3](spikes/S3.md): the Red Phone full-screen call over the lock screen, with text-to-speech.
- [S5](spikes/S5.md): a CPI sell from a PDA delegate, proven on DAMM v2 and PumpSwap.
- [S8](spikes/S8.md): a second React Native root shares one runtime with the main app.
