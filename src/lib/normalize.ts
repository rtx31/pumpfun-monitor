import { SOL_MINT, type EventKind, type NormalizedEvent, type ProviderId } from './types';

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

const KIND_MAP: Record<string, EventKind> = {
  create: 'create',
  newtoken: 'create',
  buy: 'buy',
  sell: 'sell',
  complete: 'complete',
  create_pool: 'create_pool',
  migration: 'migration',
  migrate: 'migration',
};

/**
 * Normalize one raw provider message into a NormalizedEvent, or return null
 * for acknowledgements, errors, and anything unrecognized. Parsing is
 * defensive: unknown fields are ignored and missing amounts stay null
 * instead of being guessed.
 */
export function normalizeEvent(
  raw: unknown,
  provider: ProviderId,
  receivedAt: number,
): NormalizedEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const txType = str(r.txType) ?? str(r.type) ?? str(r.event);
  if (!txType) return null;
  const kind = KIND_MAP[txType.toLowerCase()];
  if (!kind) return null;

  const mint = str(r.mint) ?? str(r.tokenMint) ?? str(r.mintAddress);
  if (!mint) return null;

  const quoteMint = str(r.quoteMint);
  const isSolQuote = !quoteMint || quoteMint === SOL_MINT;
  const quoteContextResolved =
    typeof r.quoteContextResolved === 'boolean' ? r.quoteContextResolved : isSolQuote;

  // Downstream volume/alert figures are SOL-denominated, so quoteAmount is
  // only populated for SOL-quoted markets. A resolved non-SOL amount (for
  // example 250 USDC) must never be summed or compared as if it were SOL,
  // and an unresolved quote context stays null rather than guessed.
  let quoteAmount: number | null = null;
  if (isSolQuote && quoteContextResolved) {
    quoteAmount = num(r.quoteAmount) ?? num(r.solAmount);
  }

  let marketCapQuote = quoteContextResolved ? num(r.marketCapQuote) : null;
  if (marketCapQuote === null && isSolQuote && quoteContextResolved) {
    marketCapQuote = num(r.marketCapSol);
  }

  // Unit scaling, verified against live payloads on 2026-12-13:
  // PumpDev reports vTokensInBondingCurve in raw base units (6 decimals,
  // e.g. 1073000000000000) and vQuote/vSolInBondingCurve in raw quote units
  // (e.g. 30000000000 lamports), while PumpPortal reports UI units
  // (1073000000 tokens, 30 SOL). Normalize both to UI units by magnitude:
  // a UI token reserve can never exceed the ~1B total supply, and a UI
  // virtual quote reserve is on the order of tens, never millions.
  const quoteDecimals = num(r.quoteTokenDecimals) ?? (isSolQuote ? 9 : undefined);
  const scaleTokens = (value: number | null): number | null =>
    value !== null && value > 10_000_000_000 ? value / 1_000_000 : value;
  const scaleQuote = (value: number | null): number | null =>
    value !== null && value > 1_000_000 && quoteDecimals !== undefined
      ? value / 10 ** quoteDecimals
      : value;

  const rawPool = str(r.pool) ?? str(r.poolAddress);
  // PumpPortal sends pool:"pump" on launches; that is a venue label, not a
  // pool address. Only accept plausible base58 addresses.
  const pool =
    rawPool && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(rawPool) ? rawPool : undefined;

  return {
    kind,
    provider,
    receivedAt,
    signature: str(r.signature),
    mint,
    trader: str(r.traderPublicKey) ?? str(r.trader) ?? str(r.creator) ?? str(r.creatorPublicKey),
    name: str(r.name),
    symbol: str(r.symbol),
    uri: str(r.uri) ?? str(r.metadataUri),
    quoteMint,
    quoteDecimals: num(r.quoteTokenDecimals) ?? undefined,
    quoteResolved: quoteContextResolved,
    quoteAmount,
    marketCapQuote,
    tokenAmount: num(r.tokenAmount),
    vTokensInBondingCurve: scaleTokens(num(r.vTokensInBondingCurve)),
    vQuoteInBondingCurve: scaleQuote(
      num(r.vQuoteInBondingCurve) ?? (isSolQuote ? num(r.vSolInBondingCurve) : null),
    ),
    bondingCurveKey: str(r.bondingCurveKey),
    pool,
    poolBaseReserves: scaleTokens(num(r.poolBaseReservesUi) ?? num(r.poolBaseReserves)),
    poolQuoteReserves: scaleQuote(num(r.poolQuoteReservesUi) ?? num(r.poolQuoteReserves)),
    poolEffectiveQuoteReserves: scaleQuote(
      num(r.poolEffectiveQuoteReservesUi) ??
        num(r.poolEffectiveQuoteReserves) ??
        num(r.virtualQuoteReserves),
    ),
    source: str(r.source),
    // initialBuy is a token amount, not SOL; initialQuoteAmount is the quote
    // leg, which is only a SOL amount on SOL-quoted launches.
    initialBuySol: isSolQuote && quoteContextResolved ? num(r.initialQuoteAmount) : null,
  };
}

/**
 * Dedupe key. A signature alone is not enough: one transaction can contain
 * several token legs, and the same trade can arrive from two providers.
 * Combine signature + kind + mint + trader + amount; when the signature is
 * missing, fall back to a content fingerprint with a coarse time bucket.
 */
export function dedupeKey(event: NormalizedEvent): string {
  const amount =
    event.quoteAmount !== null ? event.quoteAmount.toFixed(9) : 'na';
  const tokenAmount =
    event.tokenAmount !== null ? event.tokenAmount.toFixed(6) : 'na';
  if (event.signature) {
    return [
      event.signature,
      event.kind,
      event.mint,
      event.trader ?? '',
      amount,
      tokenAmount,
    ].join('|');
  }
  const bucket = Math.floor(event.receivedAt / 2000);
  return [
    'nosig',
    event.kind,
    event.mint,
    event.trader ?? '',
    amount,
    tokenAmount,
    bucket,
  ].join('|');
}
