# Pump.fun Monitor

A real-time monitoring terminal for pump.fun token launches, bonding-curve
trades, migrations, and PumpSwap liquidity. Built with React, TypeScript and
Vite. It is a dense, dark trading terminal — not a landing page — and it is
fully responsive from mobile to widescreen desktop.

## Features

- **Live launch feed** — new tokens with name, symbol, mint, creator, age,
  market cap (SOL + USD), rolling volume, bonding-curve progress and status.
- **Live buy/sell feed** — global and per-token, including PumpSwap AMM
  trades after migration.
- **Bonding-curve progress** — standard-curve estimate, labelled as an
  estimate, pinned to 100% on `complete` / `create_pool`.
- **Migration detection** — curve completions and canonical PumpSwap pool
  creations, with a per-token lifecycle timeline
  (launch → trades → complete → PumpSwap pool).
- **PumpSwap liquidity** — pool address, base/quote reserves, effective
  quote reserves, and an estimated liquidity figure with its method stated.
- **Filters & sorting** — search, status, minimum market cap, minimum 5m
  volume, minimum curve progress, watchlist-only; sort by newest, activity,
  market cap, volume or progress.
- **Watchlist** — star tokens or add any mint manually; persisted in
  `localStorage`. Watchlisted tokens get priority for live subscriptions.
- **Configurable alerts** — 1m/5m volume, trades-per-minute, whale trade,
  5m market-cap jump, and migration alerts, each with a cooldown, a
  human-readable trigger reason, and optional browser notifications.
  Settings persist locally.
- **Data-quality panel** — provider, tier/quota, connection status, last
  event time, event and duplicate counts, live-tracked vs snapshot tokens,
  and SOL price freshness. LIVE / STALE / DEMO states are shown prominently.
- **Demo/replay mode** — a deterministic local simulator (clearly labelled
  DEMO, fake tokens) that runs the full lifecycle including a PumpSwap
  migration, so filters, watchlist and alerts can be evaluated without
  waiting for rare live events.

## Quick start

```bash
npm install
npm run dev
```

Open the printed URL (default http://localhost:5173). The app starts in
**live mode** on the anonymous PumpDev tier — no API key required.

### Demo mode

Either pick **DEMO simulator** under Settings, or open the deep link:

```
http://localhost:5173/?mode=demo
```

Demo data is simulated locally, never touches the network, and every token
is visibly fake. Within about a minute a token completes its curve and
migrates to a simulated PumpSwap pool; lower an alert threshold (for example
whale trade ≥ 1 SOL) to watch alerts fire with reasons.

### Production build

```bash
npm run build
npm run preview
```

## Configuration

Copy `.env.example` to `.env` and adjust:

| Variable | Default | Meaning |
|---|---|---|
| `VITE_PUMPDEV_API_KEY` | _(empty)_ | Optional PumpDev key. Raises the subscription pool from 5 to 25 and the trade-message quota. |
| `VITE_DEFAULT_PROVIDER` | `pumpdev` | `pumpdev` or `pumpportal`. |
| `VITE_SUBSCRIPTION_CAP` | `5` | Max simultaneous token-trade subscriptions. Set to match your tier. |

> **Security note:** any `VITE_` variable is embedded in the browser bundle
> and visible to anyone who loads the page. That is acceptable for a free,
> rate-limited data key in a personal dashboard, but for a public production
> deployment put the key behind your own WebSocket proxy and ship no key to
> browsers. The app authenticates with a `{method:"auth"}` message rather
> than a query-string key so the key stays out of URLs and logs.

## Data sources and quotas

| Source | Use | Limits |
|---|---|---|
| PumpDev `wss://pumpdev.io/ws` (primary) | New tokens (free), token trades, curve completion, PumpSwap pool + AMM trades. A token subscription follows the full lifecycle. | Anonymous: 5 token/wallet subscriptions, ~1k trade messages/month/IP, 1 connection/IP. Free key: 25 subscriptions, ~50k messages. |
| PumpPortal `wss://pumpportal.fun/api/data` (fallback) | New tokens and migrations for free. | Token/account trade streams require a paid API key (since 2026-05-01); without one, tracked tokens stay snapshot-only and are labelled as such. One connection. |
| Jupiter Price API | SOL/USD for USD conversions, polled every 45s with a freshness timestamp. | Keyless tier is rate-limited (~0.5 req/s); the app polls far below that. |

### Subscription management

Trade streams are quota-limited, so the app runs a subscription manager:
watchlist tokens first, then the selected token, then the most recently
active tokens, up to the configured cap. Dropped mints are explicitly
unsubscribed. Tokens without a subscription slot are marked **snapshot**
(launch data only, volume reads zero) versus **live-tracked**, so coverage
is never overstated.

### Reconnects and data integrity

- Exponential backoff with jitter, re-auth and re-subscribe after reconnect.
- Watchdog: feed is marked **STALE** after 45s of silence and the socket is
  recycled after prolonged silence (half-open connection protection).
- Events are deduplicated on signature + kind + mint + trader + amounts, so
  the same trade arriving from two providers never double-counts volume.
- Malformed JSON frames are ignored.
- Non-SOL-quoted markets: volume and alert figures are SOL-denominated, so
  a non-SOL trade amount (resolved or not) is never summed or compared as
  SOL; unresolved quote contexts stay `null` and the token is flagged
  “quote unresolved” instead of guessing decimals.
- Curve completion and migration are reported separately: `complete` means
  the bonding curve finished, while only `create_pool` / migration events
  count as a PumpSwap migration.
- Provider unit differences are normalized (verified live, see Testing):
  PumpDev reports curve reserves in raw base units, PumpPortal in UI units.

## How figures are calculated

- **Bonding progress** = `(1,073,000,000 − vTokensInBondingCurve) / 793,100,000`,
  clamped to 0–1, for a standard SOL curve. Labelled an estimate;
  non-standard or non-SOL curves may differ. `complete`/`create_pool` pin
  it to 100%.
- **Rolling volume (1m/5m/15m)** = plain sum of observed buy/sell quote
  amounts in the trailing window, split by side. It only covers trades this
  client actually received, which depends on subscription coverage.
- **Estimated PumpSwap liquidity (USD)** = `2 × effective quote reserves ×
  SOL price` (one pool side doubled). An approximation of pool depth, not a
  guaranteed TVL.
- **Market cap USD** = market cap in SOL × Jupiter SOL/USD, with the price
  timestamp shown in the header.

## Testing

```bash
npm test        # vitest unit tests
npm run build   # typecheck + production build
npm run probe -- pumpdev 30     # live-feed probe (dev tool, not bundled)
npm run probe -- pumpportal 20
```

Unit tests cover provider normalization (including the live-verified raw vs
UI reserve units and unresolved non-SOL quotes), bonding progress, rolling
volume, deduplication, lifecycle tracking, alert rules with cooldowns,
formatting, metadata URL safety, and subscription prioritization.

### Live verification performed 2026-12-13

From the build sandbox (egress via an HTTP proxy; direct WebSocket egress is
intercepted and fails with TLS errors, which is a sandbox artifact, not a
provider issue):

- **PumpPortal:** socket opened, subscribed to new tokens + migrations,
  received 3 real `create` events in 20s with the expected field shape.
- **PumpDev:** first attempt through the proxy received no messages in 30s;
  on retry the socket opened and delivered **69 messages in 35s**
  (19 creates, 22 buys, 24 sells) including trades for a subscribed mint.
  This confirmed the event shapes and revealed that PumpDev reports
  `vTokensInBondingCurve`/`vQuoteInBondingCurve` in raw base units
  (e.g. `1073000000000000`, `30000000000`) while PumpPortal reports UI units
  (`1073000000`, `30`) — normalization handles both, with regression tests.
- **Jupiter SOL price:** HTTP 200 from the keyless endpoint.

Not yet observed live: a `complete`/`create_pool` migration event and
PumpSwap AMM trade payloads (rare in a short window). Those paths are
implemented from the documented event shapes and exercised end-to-end by
the demo simulator and unit tests, but should be re-verified against a
longer live capture before relying on reserve-field details.

## Project structure

```
src/
  App.tsx                  shell, feed lifecycle, subscription manager wiring
  styles.css               dark terminal theme, responsive layout
  components/
    TokenList.tsx          feed, filters, sorting, watchlist stars
    TokenDetail.tsx        sparkline, curve, liquidity, lifecycle timeline
    Panels.tsx             trades, migrations, watchlist, alerts,
                           data quality, settings
  lib/
    types.ts               shared types and defaults
    normalize.ts           provider payload -> NormalizedEvent, dedupe keys
    store.ts               event application, token/trade/migration state
    metrics.ts             bonding progress, rolling volume, liquidity, sparkline
    alerts.ts              alert rules with cooldowns and reasons
    feed.ts                WebSocket client, reconnect/watchdog, SOL price
    demo.ts                deterministic DEMO simulator
    storage.ts             localStorage persistence
    format.ts              number/address/time formatting, URL safety
    core.test.ts           unit tests
scripts/
  probe-live.mjs           live provider probe (ws + optional proxy)
docs/
  ARCHITECTURE.md          design notes and trade-offs
```

## Limitations

- Anonymous-tier quotas are small: with a cap of 5 tracked tokens, most
  launches are snapshots. A free PumpDev key (cap 25) improves coverage a
  lot.
- Volume and alert coverage only include observed trades; a token that
  loses its subscription slot stops accumulating volume until re-tracked.
- Bonding progress assumes the standard SOL curve; mayhem-mode, cashback or
  non-SOL-quoted launches can deviate.
- Token images come from third-party metadata; only https/ipfs URLs are
  rendered, with an initials fallback, and metadata is never rendered as
  HTML.
- This is a monitoring tool, not a trading client: no wallet connection, no
  order placement, no financial advice.

## License

MIT — see [LICENSE](LICENSE).
