import { CURVE_SELLABLE_TOKENS, CURVE_VIRTUAL_TOKENS_INITIAL } from './metrics';
import { SOL_MINT, type NormalizedEvent } from './types';

/**
 * Deterministic demo/replay simulator. It produces the full token lifecycle
 * (launch -> bonding-curve trades -> complete -> PumpSwap pool -> AMM trades)
 * so evaluators can exercise filters, watchlist and alerts without waiting
 * for rare live events. Every event is tagged provider:'demo' and the UI
 * labels the whole mode DEMO; nothing here pretends to be live data.
 */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES: Array<[string, string]> = [
  ['Demo Rocket Cat', 'DRCAT'],
  ['Simulated Moon Frog', 'SMFROG'],
  ['Replay Turbo Banana', 'RTBAN'],
  ['Sandbox Diamond Paws', 'SDPAWS'],
  ['Fixture Golden Retriever', 'FGRET'],
  ['Mock Laser Shark', 'MLSHARK'],
  ['Sample Cosmic Potato', 'SCPOT'],
  ['Testnet Treasure Map', 'TTM'],
];

interface DemoToken {
  mint: string;
  name: string;
  symbol: string;
  progress: number;
  mcapSol: number;
  stage: 'bonding' | 'complete' | 'pumpswap';
  poolQuoteReserves: number;
}

export class DemoSimulator {
  private rand: () => number;
  private tokens: DemoToken[] = [];
  private counter = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private onEvent: (event: NormalizedEvent) => void;

  constructor(onEvent: (event: NormalizedEvent) => void, seed = 42) {
    this.onEvent = onEvent;
    this.rand = mulberry32(seed);
  }

  start(): void {
    // Seed a few tokens immediately so the terminal is populated, with one
    // already close to migration so the full lifecycle shows quickly.
    this.spawn(0.05);
    this.spawn(0.45);
    this.spawn(0.93);
    this.timer = setInterval(() => this.tick(), 900);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private mint(): string {
    this.counter += 1;
    const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let suffix = '';
    for (let i = 0; i < 36; i += 1) {
      suffix += alphabet[Math.floor(this.rand() * alphabet.length)];
    }
    return `Demo${suffix}${this.counter}`.slice(0, 44).padEnd(44, '1');
  }

  private baseEvent(token: DemoToken): NormalizedEvent {
    return {
      kind: 'buy',
      provider: 'demo',
      receivedAt: Date.now(),
      signature: `demo-sig-${this.counter}-${Math.floor(this.rand() * 1e9)}`,
      mint: token.mint,
      quoteMint: SOL_MINT,
      quoteDecimals: 9,
      quoteResolved: true,
      quoteAmount: null,
      marketCapQuote: token.mcapSol,
      tokenAmount: null,
      vTokensInBondingCurve:
        CURVE_VIRTUAL_TOKENS_INITIAL - token.progress * CURVE_SELLABLE_TOKENS,
      vQuoteInBondingCurve: 30 + token.progress * 55,
      poolBaseReserves: null,
      poolQuoteReserves: null,
      poolEffectiveQuoteReserves: null,
    };
  }

  private spawn(startProgress: number): void {
    const [name, symbol] = NAMES[this.counter % NAMES.length];
    const token: DemoToken = {
      mint: this.mint(),
      name,
      symbol,
      progress: startProgress,
      mcapSol: 28 + startProgress * 380,
      stage: 'bonding',
      poolQuoteReserves: 0,
    };
    this.tokens.push(token);
    const event = this.baseEvent(token);
    event.kind = 'create';
    event.name = name;
    event.symbol = symbol;
    event.trader = 'DemoCreator1111111111111111111111111111111';
    event.initialBuySol = 0.5;
    this.onEvent(event);
  }

  private tick(): void {
    const now = Date.now();
    void now;
    if (this.tokens.length < 8 && this.rand() < 0.25) this.spawn(0.02);
    const active = this.tokens.filter((t) => t.stage !== 'pumpswap' || this.rand() < 0.5);
    if (active.length === 0) return;
    const token = active[Math.floor(this.rand() * active.length)];

    if (token.stage === 'bonding' && token.progress >= 1) {
      token.stage = 'complete';
      const event = this.baseEvent(token);
      event.kind = 'complete';
      this.onEvent(event);
      return;
    }
    if (token.stage === 'complete') {
      token.stage = 'pumpswap';
      token.poolQuoteReserves = 82;
      const event = this.baseEvent(token);
      event.kind = 'create_pool';
      event.pool = `DemoPool${token.mint.slice(4, 20)}111111111111111111`;
      event.poolBaseReserves = 206_900_000;
      event.poolQuoteReserves = token.poolQuoteReserves;
      event.poolEffectiveQuoteReserves = token.poolQuoteReserves;
      event.source = 'pumpswap';
      this.onEvent(event);
      return;
    }

    const isBuy = this.rand() < 0.68;
    const whale = this.rand() < 0.06;
    const amount = whale ? 8 + this.rand() * 14 : 0.05 + this.rand() * 2.4;
    if (token.stage === 'bonding') {
      token.progress = Math.min(
        1,
        Math.max(0.01, token.progress + (isBuy ? amount * 0.012 : -amount * 0.008)),
      );
      token.mcapSol = Math.max(12, token.mcapSol * (isBuy ? 1 + amount * 0.01 : 1 - amount * 0.007));
    } else {
      token.mcapSol = Math.max(80, token.mcapSol * (isBuy ? 1.02 : 0.985));
      token.poolQuoteReserves = Math.max(
        20,
        token.poolQuoteReserves + (isBuy ? amount : -amount * 0.8),
      );
    }

    const event = this.baseEvent(token);
    event.kind = isBuy ? 'buy' : 'sell';
    event.quoteAmount = amount;
    event.tokenAmount = amount * 1_000_000;
    event.trader = `DemoTrader${Math.floor(this.rand() * 999)}11111111111111111111111111111`.slice(0, 44);
    if (token.stage === 'pumpswap') {
      event.source = 'pumpswap';
      event.pool = `DemoPool${token.mint.slice(4, 20)}111111111111111111`;
      event.poolBaseReserves = 206_900_000;
      event.poolQuoteReserves = token.poolQuoteReserves;
      event.poolEffectiveQuoteReserves = token.poolQuoteReserves;
    }
    this.onEvent(event);
  }
}
