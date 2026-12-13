export type ProviderId = 'pumpdev' | 'pumpportal';
export type FeedMode = 'live' | 'demo';
export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'stale'
  | 'reconnecting'
  | 'closed'
  | 'error';

export type EventKind = 'create' | 'buy' | 'sell' | 'complete' | 'create_pool' | 'migration';
export type TokenStatus = 'bonding' | 'complete' | 'pumpswap' | 'unknown';

/** A provider-agnostic event. Amounts are UI units (already decimal-adjusted). */
export interface NormalizedEvent {
  kind: EventKind;
  provider: ProviderId | 'demo';
  receivedAt: number;
  signature?: string;
  mint: string;
  trader?: string;
  name?: string;
  symbol?: string;
  uri?: string;
  /** Quote mint. The wrapped-SOL mint means SOL-quoted. */
  quoteMint?: string;
  quoteDecimals?: number;
  /** False when the provider could not resolve a non-SOL quote context. */
  quoteResolved: boolean;
  /** Quote amount in UI units. For SOL-quoted markets this is SOL. */
  quoteAmount: number | null;
  marketCapQuote: number | null;
  tokenAmount: number | null;
  vTokensInBondingCurve: number | null;
  vQuoteInBondingCurve: number | null;
  bondingCurveKey?: string;
  pool?: string;
  poolBaseReserves: number | null;
  poolQuoteReserves: number | null;
  poolEffectiveQuoteReserves: number | null;
  source?: string;
  initialBuySol?: number | null;
}

export interface TradeRecord {
  id: string;
  mint: string;
  symbol: string;
  side: 'buy' | 'sell';
  quoteAmount: number | null;
  tokenAmount: number | null;
  trader?: string;
  signature?: string;
  source?: string;
  at: number;
}

export interface LifecycleEntry {
  kind: EventKind;
  at: number;
  detail: string;
}

export interface TokenState {
  mint: string;
  name: string;
  symbol: string;
  uri?: string;
  imageUrl?: string;
  creator?: string;
  createdAt: number;
  lastEventAt: number;
  status: TokenStatus;
  quoteMint?: string;
  quoteResolved: boolean;
  marketCapQuote: number | null;
  /** Market cap in SOL when SOL-quoted, otherwise null. */
  marketCapSol: number | null;
  bondingProgress: number | null;
  bondingEstimated: boolean;
  vTokensInBondingCurve: number | null;
  vQuoteInBondingCurve: number | null;
  pool?: string;
  poolBaseReserves: number | null;
  poolQuoteReserves: number | null;
  poolEffectiveQuoteReserves: number | null;
  trades: TradeRecord[];
  /** [timestamp, marketCapSol] samples for the sparkline. */
  mcapHistory: Array<[number, number]>;
  lifecycle: LifecycleEntry[];
  migratedAt?: number;
}

export interface MigrationRecord {
  mint: string;
  symbol: string;
  pool?: string;
  at: number;
  kind: 'complete' | 'create_pool' | 'migration';
}

export interface AlertSettings {
  enabled: boolean;
  volume1mSol: number;
  volume5mSol: number;
  tradesPerMinute: number;
  whaleTradeSol: number;
  mcapJumpPct5m: number;
  onMigration: boolean;
  cooldownSeconds: number;
  browserNotifications: boolean;
}

export interface TriggeredAlert {
  id: string;
  mint: string;
  symbol: string;
  rule: string;
  reason: string;
  at: number;
}

export interface AppSettings {
  provider: ProviderId;
  mode: FeedMode;
  subscriptionCap: number;
}

export const SOL_MINT = 'So11111111111111111111111111111111111111112';

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: true,
  volume1mSol: 25,
  volume5mSol: 75,
  tradesPerMinute: 30,
  whaleTradeSol: 10,
  mcapJumpPct5m: 100,
  onMigration: true,
  cooldownSeconds: 300,
  browserNotifications: false,
};
