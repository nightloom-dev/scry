# Long Tail: Consumer Apps with Coingecko Data

Source: https://superteam.fun/earn/listing/long-tail-consumer-apps-with-coingecko-data
Deadline: 2026-12-15T23:59:59.000Z | Rewards (total value per place, USD): {"1": 8988, "2": 7988, "3": 7238, "4": 1548, "5": 1548}

## Submission form questions

- Public GitHub repository
- Demo video, up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link
- Project name and one-line pitch
- What role does Coingecko API play in your project?
- How does your project use Solana?
- Team members' X handles
- Any feedback on building with Coingecko API? (optional)

**Note on prizes:** the amounts shown on this page are each place's total value, USDC plus a one-year Coingecko API plan. USDC goes to 1st to 3rd place only ($3,000, $2,000 and $1,250). The rest is the API plan, a subscription that can't be paid out as cash. See Prizes below for the breakdown.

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

Build something people would actually use in their everyday lives. Wallet companions, payment flows, mobile apps, browser extensions, Blinks and widgets that use Coingecko data to help people decide, pay, save or understand. Keep the interface simple: the hard data work can live in your code, but users should get a clear answer without jargon or ten-tab dashboards.

### Ideas to get started

- 
**Pre-swap token check.** Paste a Solana token address into a Blink, extension or Telegram bot and get liquidity, pool age, mint and freeze authority, holder concentration and recent sell pressure, in plain language, before you buy. Data: Token Info (security), top holders, the token's top pools, recent trades.
- 
**Pay with any token.** A Solana Pay checkout where merchants price in their own currency (EUR, GBP, CAD, AUD, MYR, NGN or PHP) and customers pay with whatever token they hold, not only stablecoins. The app quotes the live rate, checks the token has enough liquidity to swap, and settles to the merchant in USDC. Data: onchain token prices, simple price across fiat currencies, pool liquidity.
- 
**Weekly wallet digest.** Connect a wallet and get a plain-English weekly note: what your holdings are worth, what moved them, realised and unrealised PnL. Data: wallet PnL and trades, token prices.
- 
**Crypto tax tool for Solana and beyond.** Price every swap and LP move at its exact timestamp in the user's currency, across Solana and other chains, and produce a gains report ready for filing. Data: wallet trades, historical prices and OHLCV, onchain pool history across 360+ networks.
- 
**Tokenized stocks and RWA app.** One place to find and trade tokenized stocks, treasuries and other real-world assets on Solana, next to the crypto assets people already hold, showing each token's price against its reference asset and its liquidity before you trade. Data: RWA endpoints, onchain token prices, pool liquidity.
These are prompts, not requirements. Bring your own idea. For a working example from this track, see the [Wallet interface](https://faint-thicket-5vqq.here.now/recipes/consumer-wallet/) recipe in the [Long Tail Builder Kit](https://faint-thicket-5vqq.here.now/index.html).

### What judges look for

- 
**Usefulness:** a real problem for a specific user. Would someone use it next week?
- 
**Coingecko data at work:** the data drives the product, and it's used well.
- 
**Execution:** it works end to end, and a judge can run it from the README.
- 
**Solana integration:** meaningful use of Solana: onchain data, wallets, payments, programs, Actions or Blinks.
- 
**Design and demo:** clear UX and a clear 3-minute story.
This track's lens: could someone new to crypto use it without help?

### Eligibility

- 
Open to individuals and teams worldwide. Participation is subject to Superteam Earn's terms and Coingecko's [regional eligibility requirements](https://support.coingecko.com/hc/en-us/articles/51759637961881-Excluded-Countries-List).
- 
Projects must be built during the hackathon. An existing project may enter only with a new, clearly separate feature built from 1 Dec, which the README must describe.
- 
One project, one track. A team may enter several tracks with different projects and win once per track.
- 
Coingecko API data must be a core part of the product. Other APIs, data and infrastructure are welcome.
- 
The project must use Solana: Solana onchain data, or a user connects a Solana wallet, signs a transaction, pays, or uses a Solana program.
- 
Never commit API keys. Leaked keys or fabricated results take an entry out of the running.

### How to get started

- 
**Claim your complimentary Analyst access.** Fill in the [access form](https://tally.so/r/4arjxO) by 12 Dec, 23:59 UTC and we'll email you a Coingecko API key with Analyst plan access (500k calls, 500RPM), free until 31 Dec. You can build and ship with more capacity, deeper historical data and exclusive endpoints such as onchain megafilter, plus WebSocket streaming.
- 
**Set up your AI tools.** Add the [Coingecko MCP server](https://docs.coingecko.com/ai-integration/mcp-server), [Docs MCP](https://docs.coingecko.com/ai-integration/docs-mcp) and [Agent Skill](https://docs.coingecko.com/ai-integration/agent-skill) so your coding agent knows the API. Setup guides for Claude Code, Cursor, Codex and more are in [Build with AI](https://docs.coingecko.com/ai-integration).
- 
**Find your idea.** Get inspired by the examples above, or bring your own idea.
- 
**Build in public.** Share your progress on X and tag @coingecko_api and @superteam.
- 
**Submit here** before the deadline.
Need webhooks? They aren't part of hackathon access. Email support@coingecko.com with the subject line "[Hackathon] Webhook access" and our support team will help.

### Developer resources

- 
[Long Tail Builder Kit](https://faint-thicket-5vqq.here.now/): a working reference build for each track, the Coingecko endpoints behind it, and AI tool setup
- 
[Coingecko API documentation](https://docs.coingecko.com/)
- 
[Full endpoint list](https://docs.coingecko.com/reference/endpoint-overview)
- 
[Querying onchain data](https://docs.coingecko.com/docs/querying-onchain-data) (Solana's network ID is solana)
- 
[REST API and WebSocket](https://docs.coingecko.com/docs/data-delivery-methods)
- 
[Build with AI](https://docs.coingecko.com/ai-integration): setup guides for Claude Code, Cursor, Codex and more
- 
[TypeScript and Python SDKs](https://docs.coingecko.com/docs/sdk)
- 
[Case studies](https://www.coingecko.com/en/api/case-studies): how leading companies build with Coingecko API
- 
[Coingecko API guides](https://www.coingecko.com/learn/category/api): tutorials and ideas for your build
- 
[Attribution guide](https://brand.coingecko.com/resources/attribution-guide)
Quick setup for Claude Code:
```
`npx skills add coingecko/skills -g -y
claude mcp add --transport http coingecko https://mcp.pro-api.coingecko.com/mcp
claude mcp add --transport http coingecko-docs https://docs.coingecko.com/mcp`
```

### What to submit

- 
A link to your live app or demo. If there's no UI (an agent or bot), link the repo.
- 
A public GitHub repo.
- 
A demo video of up to 3 minutes (YouTube, Loom or X), viewable by anyone with the link.
- 
A README with setup steps and an .env.example (no real keys), a short "How Coingecko API is used" section, a "How Solana is used" section, two to four screenshots or GIFs, and, for an existing project, what was built from 1 Dec onwards.
- 
Coingecko API data attributed wherever it's shown, following the [attribution guide](https://brand.coingecko.com/resources/attribution-guide).
Anything else, such as docs or a deck, goes in the repo.

### Not considered for prizes

- 
Slides, mock-ups or a concept video without a working build.
- 
Projects that mention Coingecko but don't use the API in a meaningful way.
- 
A template, starter or [Builder Kit recipe](https://faint-thicket-5vqq.here.now/index.html) with a new skin and little else.
- 
Leaked API keys, fabricated results, or one project entered in several tracks.

### Prizes

The amounts shown on this page are each place's total value. This is what each place is made up of:
- 
**1st place:** $3,000 USDC + 1-year Coingecko API Lite plan (worth $5,988)
- 
**2nd place:** $2,000 USDC + 1-year Coingecko API Lite plan (worth $5,988)
- 
**3rd place:** $1,250 USDC + 1-year Coingecko API Lite plan (worth $5,988)
- 
**4th place:** 1-year Coingecko API Analyst plan (worth $1,548). This is not a cash prize.
- 
**5th place:** 1-year Coingecko API Analyst plan (worth $1,548). This is not a cash prize.

### Prize terms

- 
**What you win.** 1st to 3rd place win USDC, paid by Superteam through Earn, plus a one-year Coingecko API Lite plan (worth $5,988). 4th and 5th place win a one-year Coingecko API Analyst plan (worth $1,548), with no USDC.
- 
**Form of the reward.** Plan prizes are Coingecko API subscriptions applied to the winner's own Coingecko account. They are not paid or transferable as cash, crypto or other funds.
- 
**Activation.** Winners send us the email of the Coingecko account that should receive the plan, through a private form, within 14 days of the 22 Dec announcement. We apply the plan by 15 Jan 2027, and its 12 months start that day.
- 
**Already a paying customer?** Create a new Coingecko account for the prize and we'll apply the plan there.
- 
**No swaps or extensions.** Unused months or credits don't roll over, and the plan can't be paused, extended, transferred or exchanged for cash or crypto.
- 
**Fair use.** Prize plans follow the Coingecko API Terms of Service. Coingecko may suspend or end a prize plan for abuse, key sharing, resale or other breaches of those terms.
- 
**Places can go unawarded.** Places go only to projects that meet the judging bar, and each project can win one prize.

### Access terms (complimentary Analyst key)

- 
The key is for your own hackathon project. Don't share, sell or publish it, or use it to resell Coingecko data.
- 
No abuse, such as requesting several keys or working around rate limits.
- 
Coingecko can revoke access at any time if these terms or the Coingecko API Terms of Service are broken.
- 
Access ends on 31 Dec 2026.

### FAQ

**Does it have to be a mobile app?** No. Web apps, extensions, bots, Blinks and widgets all count. Native Android apps go in the Seeker Mobile Apps track instead.
**Do I need users before submitting?** No. Show the flow working in the demo. Early user feedback is a plus.
**What API access do I get?** A complimentary Coingecko API key with Analyst plan access until 31 Dec, covering the REST API and WebSocket. Claim it through the [access form](https://tally.so/r/4arjxO) by 12 Dec.
**What about webhooks?** They aren't part of hackathon access. Email support@coingecko.com with the subject line "[Hackathon] Webhook access".
**Can I enter more than one track?** Yes, with a different project in each. You can win once per track.
**Not sure which track fits?** If it's a native Android app, enter Seeker Mobile Apps. If the main thing you built is the agent, enter AI Agents. If it's a tool for trading or managing money, trading bots included, enter Trading. If people mainly read what it produces, enter Analytics. If they mainly use it to do something, enter Consumer.
**Where do I get help?** For hackathon questions, ask in the [builders Telegram group](https://t.me/+uEoXo_kXpe84NjM9). For Coingecko API technical questions, ask the AI assistant in the [Coingecko API docs](https://docs.coingecko.com/) for a quick answer, or email support@coingecko.com.
More questions? See the full FAQ on the [hackathon page](https://superteam.fun/earn/hackathon/long-tail).
