import type { TradeRecord } from './types';

/** Standard SOL bonding-curve constants (UI token units). */
export const CURVE_VIRTUAL_TOKENS_INITIAL = 1_073_000_000;
export const CURVE_SELLABLE_TOKENS = 793_100_000;

/**
 * Bonding-curve progress for a standard SOL curve:
 *   (initial virtual tokens - current virtual tokens) / sellable tokens
 * clamped to 0..1. This is an estimate: non-standard or non-SOL curves may
 * start from different reserves, so callers must label it as estimated.
 */
export function bondingProgress(vTokensInBondingCurve: number | null | undefined): number | null {
  if (
    vTokensInBondingCurve === null ||
    vTokensInBondingCurve === undefined ||
    !Number.isFinite(vTokensInBondingCurve)
  ) {
    return null;
  }
  const raw =
    (CURVE_VIRTUAL_TOKENS_INITIAL - vTokensInBondingCurve) / CURVE_SELLABLE_TOKENS;
  return Math.min(1, Math.max(0, raw));
}

export interface RollingVolume {
  totalSol: number;
  buySol: number;
  sellSol: number;
  trades: number;
  buys: number;
  sells: number;
}

/**
 * Rolling volume over the trailing window. Only trades with a known quote
 * amount contribute to SOL totals; every trade counts toward trade counts.
 * Method is intentionally transparent: plain sum of observed trade amounts
 * in (now - window, now]. It only covers trades this client actually saw,
 * which depends on subscription coverage.
 */
export function rollingVolume(
  trades: TradeRecord[],
  windowMs: number,
  now: number,
): RollingVolume {
  const out: RollingVolume = { totalSol: 0, buySol: 0, sellSol: 0, trades: 0, buys: 0, sells: 0 };
  const from = now - windowMs;
  for (const t of trades) {
    if (t.at <= from || t.at > now) continue;
    out.trades += 1;
    if (t.side === 'buy') out.buys += 1;
    else out.sells += 1;
    if (t.quoteAmount !== null && Number.isFinite(t.quoteAmount)) {
      out.totalSol += t.quoteAmount;
      if (t.side === 'buy') out.buySol += t.quoteAmount;
      else out.sellSol += t.quoteAmount;
    }
  }
  return out;
}

/** Percentage change of market cap versus the oldest sample inside the window. */
export function mcapChangePct(
  history: Array<[number, number]>,
  windowMs: number,
  now: number,
): number | null {
  const inWindow = history.filter(([at]) => at > now - windowMs && at <= now);
  if (inWindow.length < 2) return null;
  const first = inWindow[0][1];
  const last = inWindow[inWindow.length - 1][1];
  if (!Number.isFinite(first) || first <= 0) return null;
  return ((last - first) / first) * 100;
}

/**
 * Estimated PumpSwap liquidity in USD. Method: effective quote reserves
 * (falling back to raw quote reserves) are one side of the pool, so total
 * liquidity is approximated as 2 x quote-side value. Only valid when the
 * quote is SOL and a SOL price is known. This is an estimate, not TVL.
 */
export function estimateLiquidityUsd(
  effectiveQuoteReserves: number | null,
  quoteReserves: number | null,
  solPriceUsd: number | null,
): number | null {
  const quoteSide = effectiveQuoteReserves ?? quoteReserves;
  if (quoteSide === null || solPriceUsd === null) return null;
  if (!Number.isFinite(quoteSide) || !Number.isFinite(solPriceUsd)) return null;
  return 2 * quoteSide * solPriceUsd;
}

/** Build an SVG polyline points string from [t, v] samples. */
export function sparklinePoints(
  samples: Array<[number, number]>,
  width: number,
  height: number,
): string {
  if (samples.length === 0) return '';
  if (samples.length === 1) return `0,${height / 2} ${width},${height / 2}`;
  const values = samples.map(([, v]) => v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const t0 = samples[0][0];
  const t1 = samples[samples.length - 1][0];
  const tSpan = t1 - t0 || 1;
  return samples
    .map(([t, v]) => {
      const x = ((t - t0) / tSpan) * width;
      const y = height - 2 - ((v - min) / span) * (height - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
