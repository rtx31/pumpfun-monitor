import { describe, expect, it } from 'vitest';
import { normalizeEvent, dedupeKey } from './normalize';
import { bondingProgress, rollingVolume, estimateLiquidityUsd } from './metrics';
import { applyEvent, emptyState } from './store';
import { evaluateAlerts } from './alerts';
import { fmtNum, safeImageUrl, isValidMint } from './format';
import { prioritizeSubscriptions } from './feed';
import { DEFAULT_ALERT_SETTINGS, SOL_MINT, type NormalizedEvent } from './types';

const NOW = 1_700_000_000_000;

describe('normalizeEvent', () => {
  it('normalizes a PumpDev SOL buy', () => {
    const event = normalizeEvent(
      {
        txType: 'buy',
        signature: 'sig1',
        mint: 'Mint111',
        traderPublicKey: 'Trader111',
        quoteMint: SOL_MINT,
        quoteAmount: 1.5,
        marketCapQuote: 120,
        tokenAmount: 1_000_000,
        vTokensInBondingCurve: 900_000_000,
        vSolInBondingCurve: 40,
      },
      'pumpdev',
      NOW,
    );
    expect(event?.kind).toBe('buy');
    expect(event?.quoteAmount).toBe(1.5);
    expect(event?.marketCapQuote).toBe(120);
    expect(event?.quoteResolved).toBe(true);
  });

  it('keeps non-SOL unresolved amounts null instead of assuming decimals', () => {
    const event = normalizeEvent(
      {
        txType: 'sell',
        mint: 'Mint111',
        quoteMint: 'SomeStableMint',
        quoteAmount: 250,
        marketCapQuote: 10000,
        solAmount: 999,
        marketCapSol: 999,
        quoteContextResolved: false,
      },
      'pumpdev',
      NOW,
    );
    expect(event?.quoteAmount).toBeNull();
    expect(event?.marketCapQuote).toBeNull();
    expect(event?.quoteResolved).toBe(false);
  });

  it('never treats a resolved non-SOL quote amount as SOL volume', () => {
    const event = normalizeEvent(
      {
        txType: 'buy',
        mint: 'Mint111',
        quoteMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        quoteTokenDecimals: 6,
        quoteAmount: 250,
        marketCapQuote: 10000,
        quoteContextResolved: true,
      },
      'pumpdev',
      NOW,
    );
    // Market cap stays in its quote currency; the SOL-denominated trade
    // amount is null so volume and whale alerts cannot misread 250 USDC.
    expect(event?.quoteAmount).toBeNull();
    expect(event?.marketCapQuote).toBe(10000);
  });

  it('falls back to legacy solAmount for SOL-quoted PumpPortal events', () => {
    const event = normalizeEvent(
      { txType: 'create', mint: 'Mint111', name: 'Cat', symbol: 'CAT', solAmount: 0.5, marketCapSol: 30 },
      'pumpportal',
      NOW,
    );
    expect(event?.kind).toBe('create');
    expect(event?.quoteAmount).toBe(0.5);
    expect(event?.marketCapQuote).toBe(30);
  });

  it('scales PumpDev raw reserve units to UI units (live payload shape)', () => {
    const event = normalizeEvent(
      {
        txType: 'create',
        mint: 'JE3ietvLwhkAtWtCnB7DQDnngoHyb4CM9TRE2bxfpump',
        quoteMint: SOL_MINT,
        quoteTokenDecimals: 9,
        quoteAmount: 0.097334587,
        marketCapQuote: 27.959,
        vTokensInBondingCurve: 1073000000000000,
        vQuoteInBondingCurve: 30000000000,
        vSolInBondingCurve: 30000000000,
        initialBuy: 3470075.086473,
        initialQuoteAmount: 0.097334587,
      },
      'pumpdev',
      NOW,
    );
    expect(event?.vTokensInBondingCurve).toBe(1_073_000_000);
    expect(event?.vQuoteInBondingCurve).toBe(30);
    expect(event?.initialBuySol).toBeCloseTo(0.097334587);
    expect(bondingProgress(event?.vTokensInBondingCurve)).toBe(0);
  });

  it('keeps PumpPortal UI reserve units and drops the pool:"pump" label', () => {
    const event = normalizeEvent(
      {
        txType: 'create',
        mint: '5tGUqQLpT8h4WfEw62ETDKXaxcwfxcqTwhVUXSjHJd7g',
        solAmount: 0,
        marketCapSol: 27.959,
        vTokensInBondingCurve: 1073000000,
        vSolInBondingCurve: 30,
        pool: 'pump',
      },
      'pumpportal',
      NOW,
    );
    expect(event?.vTokensInBondingCurve).toBe(1_073_000_000);
    expect(event?.vQuoteInBondingCurve).toBe(30);
    expect(event?.pool).toBeUndefined();
  });

  it('ignores acknowledgements and malformed payloads', () => {
    expect(normalizeEvent({ method: 'subscribeNewToken', keys: [] }, 'pumpdev', NOW)).toBeNull();
    expect(normalizeEvent(null, 'pumpdev', NOW)).toBeNull();
    expect(normalizeEvent('nope', 'pumpdev', NOW)).toBeNull();
    expect(normalizeEvent({ txType: 'buy' }, 'pumpdev', NOW)).toBeNull();
  });
});

describe('bondingProgress', () => {
  it('is 0 at launch reserves and 1 when sellable tokens are gone', () => {
    expect(bondingProgress(1_073_000_000)).toBe(0);
    expect(bondingProgress(1_073_000_000 - 793_100_000)).toBe(1);
  });
  it('clamps and handles missing data', () => {
    expect(bondingProgress(2_000_000_000)).toBe(0);
    expect(bondingProgress(0)).toBe(1);
    expect(bondingProgress(null)).toBeNull();
  });
});

function trade(at: number, side: 'buy' | 'sell', amount: number | null) {
  return {
    id: `${at}-${side}`,
    mint: 'Mint111',
    symbol: 'CAT',
    side,
    quoteAmount: amount,
    tokenAmount: null,
    at,
  };
}

describe('rollingVolume', () => {
  it('sums buy/sell separately inside the window only', () => {
    const trades = [
      trade(NOW - 10_000, 'buy', 2),
      trade(NOW - 20_000, 'sell', 1),
      trade(NOW - 120_000, 'buy', 50),
      trade(NOW - 5_000, 'buy', null),
    ];
    const vol = rollingVolume(trades, 60_000, NOW);
    expect(vol.totalSol).toBe(3);
    expect(vol.buySol).toBe(2);
    expect(vol.sellSol).toBe(1);
    expect(vol.trades).toBe(3);
  });
});

describe('dedupe + store', () => {
  const buy: NormalizedEvent = {
    kind: 'buy',
    provider: 'pumpdev',
    receivedAt: NOW,
    signature: 'sigX',
    mint: 'Mint1111111111111111111111111111111111111',
    trader: 'Trader111',
    symbol: 'CAT',
    quoteMint: SOL_MINT,
    quoteResolved: true,
    quoteAmount: 2,
    marketCapQuote: 100,
    tokenAmount: 1000,
    vTokensInBondingCurve: 900_000_000,
    vQuoteInBondingCurve: 40,
    poolBaseReserves: null,
    poolQuoteReserves: null,
    poolEffectiveQuoteReserves: null,
  };

  it('dedupe key distinguishes legs of the same transaction', () => {
    const otherLeg = { ...buy, quoteAmount: 3 };
    expect(dedupeKey(buy)).not.toBe(dedupeKey(otherLeg));
    expect(dedupeKey(buy)).toBe(dedupeKey({ ...buy, provider: 'pumpportal' }));
  });

  it('drops duplicate events so volume is not double counted', () => {
    const first = applyEvent(emptyState(), buy);
    const second = applyEvent(first.state, { ...buy, provider: 'pumpportal' });
    expect(second.duplicate).toBe(true);
    expect(second.state.duplicateCount).toBe(1);
    expect(second.state.trades).toHaveLength(1);
  });

  it('tracks lifecycle through migration to PumpSwap', () => {
    let result = applyEvent(emptyState(), { ...buy, kind: 'create', signature: 'sigC' });
    result = applyEvent(result.state, { ...buy, kind: 'complete', signature: 'sigDone' });
    expect(result.token?.status).toBe('complete');
    expect(result.token?.bondingProgress).toBe(1);
    expect(result.completed).toBe(true);
    expect(result.migrated).toBe(false);
    expect(result.state.migrations).toHaveLength(0);
    result = applyEvent(result.state, {
      ...buy,
      kind: 'create_pool',
      signature: 'sigPool',
      pool: 'Pool111',
      poolQuoteReserves: 80,
      poolEffectiveQuoteReserves: 80,
    });
    expect(result.token?.status).toBe('pumpswap');
    expect(result.migrated).toBe(true);
    expect(result.state.migrations).toHaveLength(1);
    expect(result.token?.lifecycle.map((e) => e.kind)).toEqual([
      'create',
      'complete',
      'create_pool',
    ]);
  });
});

describe('alerts', () => {
  it('fires whale and volume rules with reasons, then respects cooldown', () => {
    const buy: NormalizedEvent = {
      kind: 'buy',
      provider: 'demo',
      receivedAt: NOW,
      signature: 'sigW',
      mint: 'Mint1111111111111111111111111111111111111',
      symbol: 'CAT',
      quoteMint: SOL_MINT,
      quoteResolved: true,
      quoteAmount: 30,
      marketCapQuote: 100,
      tokenAmount: 1000,
      vTokensInBondingCurve: 900_000_000,
      vQuoteInBondingCurve: 40,
      poolBaseReserves: null,
      poolQuoteReserves: null,
      poolEffectiveQuoteReserves: null,
    };
    const applied = applyEvent(emptyState(), buy);
    const cooldowns = new Map<string, number>();
    const fired = evaluateAlerts(
      applied.token!,
      applied.trade,
      false,
      false,
      DEFAULT_ALERT_SETTINGS,
      cooldowns,
      NOW,
    );
    expect(fired.map((a) => a.rule)).toContain('whale');
    expect(fired.map((a) => a.rule)).toContain('volume-1m');
    expect(fired[0].reason.length).toBeGreaterThan(10);

    const again = evaluateAlerts(
      applied.token!,
      applied.trade,
      false,
      false,
      DEFAULT_ALERT_SETTINGS,
      cooldowns,
      NOW + 1000,
    );
    expect(again).toHaveLength(0);
  });
});

describe('format + safety helpers', () => {
  it('formats compact numbers', () => {
    expect(fmtNum(1_500_000)).toBe('1.50M');
    expect(fmtNum(null)).toBe('—');
    expect(fmtNum(0)).toBe('0');
  });
  it('only allows https/ipfs image URLs', () => {
    expect(safeImageUrl('https://example.com/a.png')).toContain('https://');
    expect(safeImageUrl('ipfs://bafy123/img.png')).toBe('https://ipfs.io/ipfs/bafy123/img.png');
    expect(safeImageUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeImageUrl('data:text/html;base64,x')).toBeUndefined();
  });
  it('validates mint shape', () => {
    expect(isValidMint(SOL_MINT)).toBe(true);
    expect(isValidMint('not a mint!')).toBe(false);
  });
  it('estimates liquidity as 2x quote side', () => {
    expect(estimateLiquidityUsd(80, 70, 150)).toBe(24_000);
    expect(estimateLiquidityUsd(null, null, 150)).toBeNull();
  });
  it('prioritizes watchlist then selected then active under cap', () => {
    expect(prioritizeSubscriptions(['W1', 'W2'], 'SEL', ['A1', 'A2', 'W1'], 3)).toEqual([
      'W1',
      'W2',
      'SEL',
    ]);
  });
});
