import { dedupeKey } from './normalize';
import { bondingProgress } from './metrics';
import { safeImageUrl } from './format';
import {
  SOL_MINT,
  type MigrationRecord,
  type NormalizedEvent,
  type TokenState,
  type TradeRecord,
} from './types';

export interface MonitorState {
  tokens: Map<string, TokenState>;
  trades: TradeRecord[];
  migrations: MigrationRecord[];
  seen: Set<string>;
  seenOrder: string[];
  eventCount: number;
  duplicateCount: number;
  lastEventAt: number | null;
}

export function emptyState(): MonitorState {
  return {
    tokens: new Map(),
    trades: [],
    migrations: [],
    seen: new Set(),
    seenOrder: [],
    eventCount: 0,
    duplicateCount: 0,
    lastEventAt: null,
  };
}

const MAX_TOKENS = 400;
const MAX_TRADES = 600;
const MAX_TRADES_PER_TOKEN = 400;
const MAX_MIGRATIONS = 100;
const MAX_SEEN = 5000;
const MAX_HISTORY = 240;

function blankToken(event: NormalizedEvent): TokenState {
  return {
    mint: event.mint,
    name: event.name ?? 'Unknown token',
    symbol: event.symbol ?? '???',
    uri: event.uri,
    imageUrl: safeImageUrl(event.uri),
    creator: event.kind === 'create' ? event.trader : undefined,
    createdAt: event.receivedAt,
    lastEventAt: event.receivedAt,
    status: 'unknown',
    quoteMint: event.quoteMint,
    quoteResolved: event.quoteResolved,
    marketCapQuote: null,
    marketCapSol: null,
    bondingProgress: null,
    bondingEstimated: true,
    vTokensInBondingCurve: null,
    vQuoteInBondingCurve: null,
    poolBaseReserves: null,
    poolQuoteReserves: null,
    poolEffectiveQuoteReserves: null,
    trades: [],
    mcapHistory: [],
    lifecycle: [],
  };
}

export interface ApplyResult {
  state: MonitorState;
  token: TokenState | null;
  trade: TradeRecord | null;
  duplicate: boolean;
  /** Bonding curve finished; the PumpSwap pool may not exist yet. */
  completed: boolean;
  /** Migration evidence observed (create_pool / migration event). */
  migrated: boolean;
}

/**
 * Apply one normalized event. Returns a new state object (maps/arrays are
 * copied, untouched token objects are shared). Duplicate events are counted
 * and dropped so volume is never double-counted across providers.
 */
export function applyEvent(prev: MonitorState, event: NormalizedEvent): ApplyResult {
  const key = dedupeKey(event);
  if (prev.seen.has(key)) {
    return {
      state: { ...prev, duplicateCount: prev.duplicateCount + 1 },
      token: prev.tokens.get(event.mint) ?? null,
      trade: null,
      duplicate: true,
      completed: false,
      migrated: false,
    };
  }

  const seen = new Set(prev.seen);
  const seenOrder = [...prev.seenOrder, key];
  seen.add(key);
  while (seenOrder.length > MAX_SEEN) {
    const old = seenOrder.shift();
    if (old) seen.delete(old);
  }

  const tokens = new Map(prev.tokens);
  const existing = tokens.get(event.mint);
  const token: TokenState = existing
    ? { ...existing, trades: existing.trades, lifecycle: existing.lifecycle, mcapHistory: existing.mcapHistory }
    : blankToken(event);

  const isSolQuote = !event.quoteMint || event.quoteMint === SOL_MINT;
  token.lastEventAt = event.receivedAt;
  if (event.name) token.name = event.name;
  if (event.symbol) token.symbol = event.symbol;
  if (event.uri && !token.uri) {
    token.uri = event.uri;
    token.imageUrl = safeImageUrl(event.uri);
  }
  if (event.quoteMint) token.quoteMint = event.quoteMint;
  token.quoteResolved = event.quoteResolved;
  if (event.marketCapQuote !== null) {
    token.marketCapQuote = event.marketCapQuote;
    if (isSolQuote) {
      token.marketCapSol = event.marketCapQuote;
      const history = [...token.mcapHistory, [event.receivedAt, event.marketCapQuote] as [number, number]];
      token.mcapHistory = history.slice(-MAX_HISTORY);
    }
  }
  if (event.vTokensInBondingCurve !== null) {
    token.vTokensInBondingCurve = event.vTokensInBondingCurve;
    const progress = bondingProgress(event.vTokensInBondingCurve);
    if (progress !== null && token.status !== 'pumpswap' && token.status !== 'complete') {
      token.bondingProgress = progress;
      token.bondingEstimated = true;
    }
  }
  if (event.vQuoteInBondingCurve !== null) {
    token.vQuoteInBondingCurve = event.vQuoteInBondingCurve;
  }
  if (event.pool) token.pool = event.pool;
  if (event.poolBaseReserves !== null) token.poolBaseReserves = event.poolBaseReserves;
  if (event.poolQuoteReserves !== null) token.poolQuoteReserves = event.poolQuoteReserves;
  if (event.poolEffectiveQuoteReserves !== null) {
    token.poolEffectiveQuoteReserves = event.poolEffectiveQuoteReserves;
  }

  let trade: TradeRecord | null = null;
  let completed = false;
  let migrated = false;
  const lifecycle = [...token.lifecycle];
  const pushLifecycle = (detail: string) => {
    if (!lifecycle.some((entry) => entry.kind === event.kind)) {
      lifecycle.push({ kind: event.kind, at: event.receivedAt, detail });
    }
  };

  switch (event.kind) {
    case 'create': {
      token.creator = event.trader ?? token.creator;
      token.createdAt = Math.min(token.createdAt, event.receivedAt);
      if (token.status === 'unknown') token.status = 'bonding';
      if (token.bondingProgress === null) token.bondingProgress = 0;
      pushLifecycle('Token launched on the bonding curve');
      break;
    }
    case 'buy':
    case 'sell': {
      if (token.status === 'unknown') token.status = event.source === 'pumpswap' ? 'pumpswap' : 'bonding';
      if (event.source === 'pumpswap') token.status = 'pumpswap';
      trade = {
        id: key,
        mint: event.mint,
        symbol: token.symbol,
        side: event.kind,
        quoteAmount: event.quoteAmount,
        tokenAmount: event.tokenAmount,
        trader: event.trader,
        signature: event.signature,
        source: event.source,
        at: event.receivedAt,
      };
      token.trades = [...token.trades, trade].slice(-MAX_TRADES_PER_TOKEN);
      break;
    }
    case 'complete': {
      token.status = 'complete';
      token.bondingProgress = 1;
      token.bondingEstimated = false;
      pushLifecycle('Bonding curve complete');
      // Completion alone does not prove the PumpSwap pool exists yet, so it
      // is reported separately and never counted as a migration.
      completed = true;
      break;
    }
    case 'create_pool': {
      token.status = 'pumpswap';
      token.bondingProgress = 1;
      token.bondingEstimated = false;
      token.migratedAt = event.receivedAt;
      pushLifecycle('Canonical PumpSwap pool created');
      migrated = true;
      break;
    }
    case 'migration': {
      if (token.status !== 'pumpswap') token.status = 'complete';
      token.bondingProgress = 1;
      token.bondingEstimated = false;
      token.migratedAt = event.receivedAt;
      pushLifecycle('Migration observed');
      migrated = true;
      break;
    }
  }
  token.lifecycle = lifecycle;
  tokens.set(event.mint, token);

  // Bound memory: drop the least recently active non-migrated tokens.
  if (tokens.size > MAX_TOKENS) {
    const sorted = [...tokens.values()].sort((a, b) => a.lastEventAt - b.lastEventAt);
    for (const stale of sorted) {
      if (tokens.size <= MAX_TOKENS) break;
      if (stale.mint !== event.mint) tokens.delete(stale.mint);
    }
  }

  const trades = trade ? [trade, ...prev.trades].slice(0, MAX_TRADES) : prev.trades;
  const migrations = migrated
    ? [
        {
          mint: event.mint,
          symbol: token.symbol,
          pool: token.pool,
          at: event.receivedAt,
          kind: event.kind as MigrationRecord['kind'],
        },
        ...prev.migrations,
      ].slice(0, MAX_MIGRATIONS)
    : prev.migrations;

  return {
    state: {
      tokens,
      trades,
      migrations,
      seen,
      seenOrder,
      eventCount: prev.eventCount + 1,
      duplicateCount: prev.duplicateCount,
      lastEventAt: event.receivedAt,
    },
    token,
    trade,
    duplicate: false,
    completed,
    migrated,
  };
}
