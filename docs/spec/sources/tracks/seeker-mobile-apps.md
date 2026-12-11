# Long Tail: Seeker Mobile Apps with Coingecko Data

Source: https://superteam.fun/earn/listing/long-tail-seeker-mobile-apps-with-coingecko-data
Deadline: 2026-12-15T23:59:59.000Z | Rewards (total value per place, USD): {"1": 6048, "2": 4548, "3": 3298, "4": 1274, "5": 1274}

## Submission form questions

- Public GitHub repository
- Link to your installable APK (a GitHub release works)
- Demo video, up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link, showing the wallet flow
- Project name and one-line pitch
- What role does Coingecko API play in your project?
- How does your app use Solana (Mobile Wallet Adapter or Seeker Connect)?
- Team members' X handles
- Any feedback on building with Coingecko API? (optional)

**Note on prizes:** the amounts shown on this page are each place's total value: USDC, Seeker devices (valued at $500 each) and a Coingecko API Analyst plan. USDC goes to 1st to 3rd place only ($3,000, $2,000 and $1,250). Devices and plans can't be paid out as cash. See Prizes below for the breakdown.

### About Coingecko API

[Coingecko API](https://www.coingecko.com/en/api) covers the long tail of markets:
- 
21,000+ coins across 1,500+ exchanges
- 
51M+ onchain tokens across 360+ networks and 2,000+ DEXes
- 
Tokenized stocks, ETFs and commodities
Data includes:
- 
Real-time and historical prices back to 2013
- 
DEX pools, trades and OHLCV
- 
Token security and holder data
- 
Wallet PnL and public treasuries
It plugs into AI coding tools through the Coingecko MCP server, Docs MCP and Agent Skill. Every registered hackathon builder gets complimentary Analyst plan access until 31 Dec, with higher limits and exclusive endpoints.

### About this track

A Solana Mobile track for the [Long Tail hackathon](https://superteam.fun/earn/hackathon/long-tail).
Build a native Android app for Seeker that only makes sense on a phone, with Coingecko market data at its core and Solana as the backbone. Use what a device in your pocket can do, such as the camera, NFC, push notifications, location or tap to pay, to turn live prices, liquidity and token data into something people would keep on their home screen.
The winning apps are the ones we would want to see on the Solana dApp Store tomorrow. 8 Seeker devices go to the top five teams.

### Ideas to get started

- 
**Price alerts that actually arrive.** Set alerts on any of the 51M+ tokens Coingecko covers and get a push notification on your phone when the price, liquidity or a holder threshold is crossed, with a one-tap swap from the notification. Data: simple price, onchain token price, top holders.
- 
**Scan before you buy.** Point the camera at a token QR code or paste an address and get liquidity, pool age, mint and freeze authority, holder concentration and recent sell pressure in plain language, then buy through your wallet. Data: Token Info (security), top holders, a token's top pools, recent trades.
- 
**Tap to pay with any token.** A point-of-sale or peer-to-peer payment flow over NFC or QR where the merchant prices in local fiat and the customer pays with whatever token they hold, settled in USDC. Data: simple price across fiat currencies, onchain token prices, pool liquidity.
- 
**Home-screen portfolio widget.** Connect a wallet once and see what your holdings are worth, what moved them and realised and unrealised PnL in an Android widget that stays current. Data: wallet PnL and trades, token prices, OHLCV.
- 
**Tokenized stocks in your pocket.** Find and trade tokenized stocks, treasuries and other real-world assets on Solana next to the crypto you already hold, with each token's price against its reference asset and its liquidity before you trade. Data: RWA endpoints, onchain token prices, pool liquidity.
These are prompts, not requirements. Bring your own idea. Anything that is a real mobile app, uses Coingecko data and uses Solana qualifies.

### What judges look for

- 
**Usefulness:** a real problem for a specific user. Would someone use it next week?
- 
**Coingecko data at work:** the data drives the product, and it's used well.
- 
**Execution:** it works end to end. Judges install the APK and run the connect and sign flow themselves.
- 
**Solana integration:** meaningful use of Solana through Mobile Wallet Adapter or Seeker Connect: wallets, payments, programs or onchain data.
- 
**Design and demo:** clear mobile UX and a clear 3-minute story.
This track's lens: does it only make sense on a phone, and does the wallet flow work when a judge installs the APK?
Bonus points for Seeker-specific features: SKR, the Seeker Genesis Token, and a project that is ready to submit to the dApp Store.

### Requirements

- 
**Start from an official template.** Scaffold your app with `npx solana-mobile@latest create` and pick a template from [templates.solanamobile.com](https://templates.solanamobile.com). The templates come with Mobile Wallet Adapter already wired up, so you start from something that works.
- 
**Native Android app.** Expo, React Native or Kotlin, matching the available templates. Wrapped web apps are not accepted, including PWAs packaged with Bubblewrap or the Solana Mobile webshell.
- 
**Working wallet flow.** The app must connect and sign through Mobile Wallet Adapter or Seeker Connect.
- 
**Coingecko API at the core.** Coingecko data must be a core part of the product, and attributed wherever it is shown, following the [attribution guide](https://brand.coingecko.com/resources/attribution-guide). Other APIs, data and infrastructure are welcome.
- 
**Keep your API key out of the APK.** Anything bundled in an APK can be extracted, and a leaked key takes an entry out of the running. Call Coingecko through a small proxy or backend you control, so no API key ships in the app, and never commit a key to the repo.
- 
**Deployed.** The app works against devnet or mainnet.

### Eligibility

- 
Open to individuals and teams worldwide. Participation is subject to Superteam Earn's terms and Coingecko's [regional eligibility requirements](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List).
- 
Projects must be built during the hackathon. An existing project may enter only with a new, clearly separate feature built from 1 Dec, which the README must describe.
- 
One project, one track. A mobile app enters either this track or Consumer Apps, not both. A team may enter several tracks with different projects and win once per track.

### How to get started

- 
**Claim your complimentary Analyst access.** Fill in the [access form](https://tally.so/r/4arjxO) by 12 Dec, 23:59 UTC and you'll get a Coingecko API key with Analyst plan access, free until 31 Dec.
- 
**Scaffold your app.** Run `npx solana-mobile@latest create` and pick a template. Connect and sign with the Fake Wallet before you write any feature code.
- 
**Set up your AI tools.** Add the [Solana Mobile agent skills](https://github.com/solana-mobile/solana-mobile-skills) so your coding agent builds against the real Solana Mobile SDKs, and the Coingecko [MCP server](https://docs.coingecko.com/ai-integration/mcp-server), [Docs MCP](https://docs.coingecko.com/ai-integration/docs-mcp) and [Agent Skill](https://docs.coingecko.com/ai-integration/agent-skill) so it knows the API.
- 
**Find your idea.** Get inspired by the examples above, or bring your own.
- 
**Build in public.** Share your progress on X and tag `@solanamobile`, `@coingecko_api` and `@superteam`.
- 
**Submit here** before the deadline.
Quick setup for Claude Code:
```
`npx skills add solana-mobile/solana-mobile-skills -g -y
npx skills add coingecko/skills -g -y
claude mcp add --transport http coingecko https://mcp.pro-api.coingecko.com/mcp
claude mcp add --transport http coingecko-docs https://docs.coingecko.com/mcp`
```

### Developer resources

Solana Mobile:
- 
[Solana Mobile docs](https://docs.solanamobile.com)
- 
[Templates](https://templates.solanamobile.com) and the Solana Mobile CLI: `npx solana-mobile@latest create`
- 
[Agent skills](https://github.com/solana-mobile/solana-mobile-skills) for Claude Code, Codex, Cursor and other coding agents
- 
[React Native and Expo quickstart](https://docs.solanamobile.com/get-started/react-native/quickstart)
- 
[Kotlin quickstart](https://docs.solanamobile.com/get-started/kotlin/quickstart)
- 
[Mobile Wallet Adapter](https://docs.solanamobile.com/get-started/mobile-wallet-adapter)
- 
[Seeker Connect](https://docs.solanamobile.com/solana-mobile-stack/seeker-connect) and its [quickstart](https://docs.solanamobile.com/solana-mobile-stack/seeker-connect-quickstart)
- 
[Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases) for testing the wallet flow on any Android device or emulator
- 
[dApp Store publishing guide](https://docs.solanamobile.com/dapp-store/intro)
- 
[YouTube playlist](https://www.youtube.com/playlist?list=PLQQcAh7_ZuDE) with the Solana Mobile Developer Guides
Coingecko API:
- 
[Long Tail Builder Kit](https://faint-thicket-5vqq.here.now/): a working reference build for each track, the Coingecko endpoints behind it, and AI tool setup
- 
[Coingecko API documentation](https://docs.coingecko.com/) and the [full endpoint list](https://docs.coingecko.com/reference/endpoint-overview)
- 
[Querying onchain data](https://docs.coingecko.com/docs/querying-onchain-data) (Solana's network ID is `solana`)
- 
[REST API and WebSocket](https://docs.coingecko.com/docs/data-delivery-methods)
- 
[Build with AI](https://docs.coingecko.com/ai-integration): setup guides for Claude Code, Cursor, Codex and more
- 
[TypeScript and Python SDKs](https://docs.coingecko.com/docs/sdk)
- 
[Attribution guide](https://brand.coingecko.com/resources/attribution-guide)

### What to submit

- 
A public GitHub repo.
- 
An installable APK, linked from the README (a GitHub release works).
- 
A demo video of up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link, showing the wallet flow on a Seeker, an Android device or an emulator with the Fake Wallet.
- 
A README with setup steps and an `.env.example` (no real keys), a short "How Coingecko API is used" section, a "How Solana Mobile is used" section, two to four screenshots or GIFs, and, for an existing project, what was built from 1 Dec onwards.
- 
Coingecko API data attributed wherever it's shown.

### Not considered for prizes

- 
Web apps, PWAs or wrapped web apps of any kind.
- 
Apps where the wallet flow does not work when judges install the APK.
- 
Claimed integrations that are not in the code. "Uses MWA" or "uses Coingecko" in a README or an agent summary does not count, only a working flow does.
- 
A template with a new skin and little else. Starting from a template is required, stopping there is not enough.
- 
Slides, mock-ups or a concept video without a working build.
- 
Leaked API keys, fabricated results, or one project entered in several tracks.

### Prizes

The amounts shown on this page are each place's total value. 8 Seeker devices, $6,250 in USDC and Coingecko API plans go to five places. Each place's total counts a Seeker at $500, a 1-year Analyst plan at $1,548 and a 6-month Analyst plan at $774.
- 
**1st place:** $3,000 USDC + 3 Seekers + 1-year Coingecko API Analyst plan ($6,048 total value)
- 
**2nd place:** $2,000 USDC + 2 Seekers + 1-year Coingecko API Analyst plan ($4,548 total value)
- 
**3rd place:** $1,250 USDC + 1 Seeker + 1-year Coingecko API Analyst plan ($3,298 total value)
- 
**4th place:** 1 Seeker + 6-month Coingecko API Analyst plan ($1,274 total value). This is not a cash prize.
- 
**5th place:** 1 Seeker + 6-month Coingecko API Analyst plan ($1,274 total value). This is not a cash prize.

### Prize terms

- 
USDC and Seekers are provided by Solana Mobile and paid or shipped to winners directly. Winners complete KYC with Solana Mobile before payout.
- 
Plan prizes are Coingecko API subscriptions applied to the winner's own Coingecko account. They are not paid or transferable as cash, crypto or other funds, and follow the same activation and fair-use terms as the other tracks.
- 
Devices ship to the winning team after the 22 Dec announcement, subject to Seeker shipping availability in the winner's country.
- 
Places go only to projects that meet the judging bar, and each project can win one prize.

### FAQ

**Does it have to be a native app?** Yes. This track is about what a phone can do that a browser tab can't. Wrapped web apps and PWAs are rejected, even if they run on a Seeker.
**Do I need a Seeker?** No. Any Android device or emulator with the Fake Wallet works for building and for the demo. A Seeker lets you show SKR, the Seeker Genesis Token and Seeker Connect.
**Devnet or mainnet?** Either.
**My app is mobile, which track do I enter?** This one. One project enters one track, so pick this track over Consumer Apps if the main thing you built is a mobile app.
**What API access do I get?** A complimentary Coingecko API key with Analyst plan access until 31 Dec, covering the REST API and WebSocket. Claim it through the [access form](https://tally.so/r/4arjxO) by 12 Dec.
**Where do I get help?** For hackathon questions, ask in the [builders Telegram group](https://t.me/+uEoXo_kXpe84NjM9). For Solana Mobile questions, ask in the [Solana Mobile Discord](https://discord.gg/solanamobile). For Coingecko API questions, ask the AI assistant in the [Coingecko API docs](https://docs.coingecko.com/) or email support@coingecko.com.
More questions? See the full FAQ on the [hackathon page](https://superteam.fun/earn/hackathon/long-tail).
