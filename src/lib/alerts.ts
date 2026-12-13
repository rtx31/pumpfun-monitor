import { mcapChangePct, rollingVolume } from './metrics';
import type { AlertSettings, TokenState, TradeRecord, TriggeredAlert } from './types';

export type CooldownMap = Map<string, number>;

function makeAlert(
  token: TokenState,
  rule: string,
  reason: string,
  now: number,
): TriggeredAlert {
  return {
    id: `${token.mint}|${rule}|${now}`,
    mint: token.mint,
    symbol: token.symbol,
    rule,
    reason,
    at: now,
  };
}

/**
 * Evaluate alert rules for one token after an event was applied.
 * Each (mint, rule) pair respects the configured cooldown, so a hot token
 * cannot spam the same alert. Every alert carries a human-readable reason
 * with the observed value and the threshold it crossed, which makes the
 * rules testable in demo mode.
 */
export function evaluateAlerts(
  token: TokenState,
  trade: TradeRecord | null,
  migrated: boolean,
  completed: boolean,
  settings: AlertSettings,
  cooldowns: CooldownMap,
  now: number,
): TriggeredAlert[] {
  if (!settings.enabled) return [];
  const fired: TriggeredAlert[] = [];
  const cooldownMs = Math.max(0, settings.cooldownSeconds) * 1000;

  const tryFire = (rule: string, reason: string) => {
    const key = `${token.mint}|${rule}`;
    const last = cooldowns.get(key);
    if (last !== undefined && now - last < cooldownMs) return;
    cooldowns.set(key, now);
    fired.push(makeAlert(token, rule, reason, now));
  };

  if (completed && settings.onMigration) {
    tryFire(
      'curve-complete',
      `${token.symbol} completed its bonding curve; PumpSwap pool not yet observed`,
    );
  }
  if (migrated && settings.onMigration) {
    tryFire('migration', `${token.symbol} migrated to its canonical PumpSwap pool`);
  }

  if (trade && trade.quoteAmount !== null && trade.quoteAmount >= settings.whaleTradeSol) {
    tryFire(
      'whale',
      `${trade.side.toUpperCase()} of ${trade.quoteAmount.toFixed(2)} SOL crossed the ${settings.whaleTradeSol} SOL whale threshold`,
    );
  }

  const vol1 = rollingVolume(token.trades, 60_000, now);
  if (vol1.totalSol >= settings.volume1mSol && settings.volume1mSol > 0) {
    tryFire(
      'volume-1m',
      `1m volume ${vol1.totalSol.toFixed(2)} SOL (buy ${vol1.buySol.toFixed(2)} / sell ${vol1.sellSol.toFixed(2)}) crossed ${settings.volume1mSol} SOL`,
    );
  }
  if (vol1.trades >= settings.tradesPerMinute && settings.tradesPerMinute > 0) {
    tryFire(
      'trade-rate',
      `${vol1.trades} trades in the last minute crossed the ${settings.tradesPerMinute}/min threshold`,
    );
  }

  const vol5 = rollingVolume(token.trades, 5 * 60_000, now);
  if (vol5.totalSol >= settings.volume5mSol && settings.volume5mSol > 0) {
    tryFire(
      'volume-5m',
      `5m volume ${vol5.totalSol.toFixed(2)} SOL crossed ${settings.volume5mSol} SOL`,
    );
  }

  const jump = mcapChangePct(token.mcapHistory, 5 * 60_000, now);
  if (jump !== null && jump >= settings.mcapJumpPct5m && settings.mcapJumpPct5m > 0) {
    tryFire(
      'mcap-jump',
      `Market cap rose ${jump.toFixed(1)}% within 5 minutes (threshold ${settings.mcapJumpPct5m}%)`,
    );
  }

  return fired;
}
