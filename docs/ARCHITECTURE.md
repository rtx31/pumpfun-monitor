# Architecture notes

## Shape

Single-page React + TypeScript app (Vite). No backend is required for the
anonymous/free tiers; an optional WebSocket proxy is recommended only if a
paid key must be hidden from browsers.

```
PumpDev WS ──┐
PumpPortal WS ┼─> FeedClient ─> normalizeEvent ─> applyEvent (store)
DemoSimulator ┘        │                              │
                       │ status                       ├─> evaluateAlerts
Jupiter price ─────────┴─> App state ─────────────────┴─> React panels
```

## Key decisions

- **Provider-agnostic events.** Both providers (and the demo simulator)
  emit `NormalizedEvent`. UI and metrics never see provider payloads, so a
  provider swap or a third source is a normalization change only.
- **Honest coverage.** Trade quotas mean most tokens cannot be live-tracked
  at once. The subscription manager (watchlist > selected > most active,
  capped by tier) plus explicit `live-tracked` vs `snapshot` badges keep
  the UI from implying coverage it does not have. Volume is labelled
  “observed trades only”.
- **Dedupe beyond signature.** One transaction can contain several token
  legs and the same trade can arrive from two providers, so the dedupe key
  combines signature, kind, mint, trader and amounts. Duplicates are
  counted in the data-quality panel.
- **Unit normalization from live evidence.** PumpDev reports curve reserves
  in raw base units; PumpPortal reports UI units. Magnitude-based scaling
  normalizes both, locked in by regression tests using live-shaped
  payloads captured 2026-12-13.
- **Unresolved quotes stay null.** For non-SOL markets whose quote context
  the provider cannot resolve, amounts are shown as unavailable rather
  than computed with an assumed decimal count.
- **Reconnect discipline.** Exponential backoff with jitter, re-auth via
  message (never query string), full re-subscribe, explicit unsubscribe
  diffs, a 45s stale marker and forced recycling of half-open sockets.
- **Demo parity.** The simulator emits the same normalized events through
  the same store/alert pipeline, so demo mode tests the real code paths.
  It is deterministic (seeded), clearly labelled, and never mixes with
  live data (switching modes resets session state).
- **Bounded memory.** Tokens, trades, migrations, history samples and the
  dedupe set are all capped; least-recently-active tokens are evicted.
- **Metadata safety.** Token images only load over https/ipfs, metadata
  JSON is parsed as data, and nothing from metadata is rendered as HTML.

## Trade-offs

- Client-only means provider quotas apply per visitor IP and any shipped
  API key is public. A small proxy would fix both and could fan out one
  upstream connection to many viewers; the `FeedClient` boundary is where
  that would slot in.
- Rolling volume is computed from locally observed trades rather than an
  indexed API, trading completeness for zero-backend simplicity and
  transparent methodology.
- Bonding progress uses standard-curve constants instead of reading the
  curve account on-chain; it is labelled an estimate and pinned to 100% by
  explicit lifecycle events.
