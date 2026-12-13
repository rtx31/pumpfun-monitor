import { normalizeEvent } from './normalize';
import type { ConnectionStatus, NormalizedEvent, ProviderId } from './types';

export interface FeedCallbacks {
  onEvent: (event: NormalizedEvent) => void;
  onStatus: (status: ConnectionStatus, detail?: string) => void;
  onRawMessage?: (at: number) => void;
}

export interface FeedOptions {
  provider: ProviderId;
  /** Optional PumpDev API key. Exposed in the browser bundle if set via env. */
  apiKey?: string;
  subscriptionCap: number;
}

const ENDPOINTS: Record<ProviderId, string> = {
  pumpdev: 'wss://pumpdev.io/ws',
  pumpportal: 'wss://pumpportal.fun/api/data',
};

const STALE_AFTER_MS = 45_000;
const WATCHDOG_MS = 5_000;

/**
 * Live WebSocket feed client.
 *
 * - One connection per provider (both providers limit connections per IP).
 * - Reconnects with exponential backoff + jitter, re-authenticates and
 *   re-subscribes after every reconnect.
 * - A watchdog marks the feed STALE when no message arrives for 45s and
 *   forces a reconnect after prolonged silence.
 * - Token-trade subscriptions are diffed: only newly tracked mints are
 *   subscribed and dropped mints are explicitly unsubscribed, respecting
 *   the configured tier cap.
 * - Malformed JSON frames are ignored, never thrown into the UI.
 */
export class FeedClient {
  private ws: WebSocket | null = null;
  private callbacks: FeedCallbacks;
  private options: FeedOptions;
  private tracked = new Set<string>();
  private subscribed = new Set<string>();
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private lastMessageAt = 0;
  private stopped = true;
  private status: ConnectionStatus = 'idle';

  constructor(options: FeedOptions, callbacks: FeedCallbacks) {
    this.options = options;
    this.callbacks = callbacks;
  }

  start(): void {
    this.stopped = false;
    this.connect();
    this.watchdogTimer = setInterval(() => this.watchdog(), WATCHDOG_MS);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // already closed
      }
      this.ws = null;
    }
    this.subscribed.clear();
    this.setStatus('closed');
  }

  /** Replace the tracked-mint set (already prioritized by the caller). */
  setTrackedMints(mints: string[]): void {
    const capped = mints.slice(0, Math.max(0, this.options.subscriptionCap));
    this.tracked = new Set(capped);
    this.syncSubscriptions();
  }

  get trackedMints(): string[] {
    return [...this.tracked];
  }

  private setStatus(status: ConnectionStatus, detail?: string): void {
    if (this.status === status && !detail) return;
    this.status = status;
    this.callbacks.onStatus(status, detail);
  }

  private connect(): void {
    if (this.stopped) return;
    this.setStatus(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting');
    let ws: WebSocket;
    try {
      ws = new WebSocket(ENDPOINTS[this.options.provider]);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.lastMessageAt = Date.now();
      this.subscribed.clear();
      // Authenticate via message, not the query string, so the key does not
      // end up in URLs/logs. PumpPortal trade subscriptions need a paid key;
      // without one we only use its free new-token + migration streams.
      if (this.options.provider === 'pumpdev' && this.options.apiKey) {
        this.send({ method: 'auth', key: this.options.apiKey });
      }
      this.send({ method: 'subscribeNewToken' });
      if (this.options.provider === 'pumpportal') {
        this.send({ method: 'subscribeMigration' });
      }
      this.syncSubscriptions(true);
      this.setStatus('live');
    };

    ws.onmessage = (message) => {
      this.lastMessageAt = Date.now();
      this.callbacks.onRawMessage?.(this.lastMessageAt);
      if (this.status === 'stale') this.setStatus('live');
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(message.data));
      } catch {
        return; // ignore malformed frames
      }
      const event = normalizeEvent(parsed, this.options.provider, Date.now());
      if (event) this.callbacks.onEvent(event);
    };

    ws.onerror = () => {
      this.setStatus('error', 'WebSocket error');
    };

    ws.onclose = () => {
      this.ws = null;
      this.subscribed.clear();
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    const base = Math.min(30_000, 1_000 * 2 ** Math.min(this.reconnectAttempt, 5));
    const delay = base + Math.random() * 500;
    this.setStatus('reconnecting', `retry in ${Math.round(delay / 1000)}s`);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private watchdog(): void {
    if (this.stopped || !this.ws) return;
    const silence = Date.now() - this.lastMessageAt;
    if (silence > STALE_AFTER_MS * 3) {
      // Prolonged silence: the socket is probably half-open. Force a cycle.
      try {
        this.ws.close();
      } catch {
        // onclose will schedule the reconnect
      }
    } else if (silence > STALE_AFTER_MS && this.status === 'live') {
      this.setStatus('stale', `no messages for ${Math.round(silence / 1000)}s`);
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private syncSubscriptions(force = false): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    // PumpPortal token trades require a paid key; without one, tracked
    // mints stay snapshot-only and the UI labels them as such.
    if (this.options.provider === 'pumpportal' && !this.options.apiKey) return;

    const toAdd = [...this.tracked].filter((mint) => force || !this.subscribed.has(mint));
    const toRemove = [...this.subscribed].filter((mint) => !this.tracked.has(mint));
    if (toRemove.length > 0) {
      this.send({ method: 'unsubscribeTokenTrade', keys: toRemove });
      for (const mint of toRemove) this.subscribed.delete(mint);
    }
    if (toAdd.length > 0) {
      this.send({ method: 'subscribeTokenTrade', keys: toAdd });
      for (const mint of toAdd) this.subscribed.add(mint);
    }
  }
}

/** Prioritize which mints get live trade subscriptions under the tier cap. */
export function prioritizeSubscriptions(
  watchlist: string[],
  selectedMint: string | null,
  activeMintsByRecency: string[],
  cap: number,
): string[] {
  const ordered: string[] = [];
  const push = (mint: string | null | undefined) => {
    if (mint && !ordered.includes(mint)) ordered.push(mint);
  };
  for (const mint of watchlist) push(mint);
  push(selectedMint);
  for (const mint of activeMintsByRecency) push(mint);
  return ordered.slice(0, Math.max(0, cap));
}

const SOL_PRICE_URL =
  'https://api.jup.ag/price/v3?ids=So11111111111111111111111111111111111111112';

export interface SolPrice {
  usd: number;
  fetchedAt: number;
}

/** Fetch SOL/USD from Jupiter's keyless price API. Poll sparingly. */
export async function fetchSolPrice(): Promise<SolPrice | null> {
  try {
    const response = await fetch(SOL_PRICE_URL);
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, { usdPrice?: number }>;
    const usd = data['So11111111111111111111111111111111111111112']?.usdPrice;
    if (typeof usd !== 'number' || !Number.isFinite(usd)) return null;
    return { usd, fetchedAt: Date.now() };
  } catch {
    return null;
  }
}
