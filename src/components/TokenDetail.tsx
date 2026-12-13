import { fmtAge, fmtNum, fmtPct, fmtSol, fmtTime, fmtUsd, shortAddr } from '../lib/format';
import { estimateLiquidityUsd, rollingVolume, sparklinePoints } from '../lib/metrics';
import type { TokenState } from '../lib/types';
import { TokenAvatar } from './TokenList';

interface Props {
  token: TokenState | null;
  solPriceUsd: number | null;
  now: number;
  tracked: boolean;
}

export function TokenDetail({ token, solPriceUsd, now, tracked }: Props) {
  if (!token) {
    return (
      <section className="panel detail-panel" aria-label="Token detail">
        <div className="panel-head">
          <h2>Token detail</h2>
        </div>
        <p className="empty">Select a token from the feed to inspect its curve, liquidity and lifecycle.</p>
      </section>
    );
  }

  const vol1 = rollingVolume(token.trades, 60_000, now);
  const vol5 = rollingVolume(token.trades, 5 * 60_000, now);
  const vol15 = rollingVolume(token.trades, 15 * 60_000, now);
  const liquidityUsd = estimateLiquidityUsd(
    token.poolEffectiveQuoteReserves,
    token.poolQuoteReserves,
    solPriceUsd,
  );
  const points = sparklinePoints(token.mcapHistory, 320, 72);

  return (
    <section className="panel detail-panel" aria-label={`Detail for ${token.symbol}`}>
      <div className="panel-head">
        <h2>
          <TokenAvatar token={token} size={28} /> {token.symbol}{' '}
          <span className="muted">{token.name}</span>
        </h2>
        <span className={`badge status-${token.status}`}>{token.status}</span>
      </div>

      <p className="mint-line">
        <code>{token.mint}</code>
        <span className={`badge ${tracked ? 'badge-live' : 'badge-snapshot'}`}>
          {tracked ? 'live-tracked' : 'snapshot only'}
        </span>
      </p>
      <p className="links">
        <a href={`https://pump.fun/coin/${token.mint}`} target="_blank" rel="noreferrer">
          pump.fun
        </a>
        <a href={`https://solscan.io/token/${token.mint}`} target="_blank" rel="noreferrer">
          Solscan
        </a>
        <a href={`https://dexscreener.com/solana/${token.mint}`} target="_blank" rel="noreferrer">
          DexScreener
        </a>
        {token.pool && (
          <a href={`https://solscan.io/account/${token.pool}`} target="_blank" rel="noreferrer">
            Pool {shortAddr(token.pool)}
          </a>
        )}
      </p>

      <div className="detail-grid">
        <div>
          <span className="stat-label">Market cap</span>
          <strong>{fmtSol(token.marketCapSol)}</strong>
          <span className="muted">
            {solPriceUsd && token.marketCapSol ? fmtUsd(token.marketCapSol * solPriceUsd) : 'USD —'}
          </span>
        </div>
        <div>
          <span className="stat-label">Age</span>
          <strong>{fmtAge(token.createdAt, now)}</strong>
          <span className="muted">creator {shortAddr(token.creator)}</span>
        </div>
        <div>
          <span className="stat-label">Volume 1m / 5m / 15m</span>
          <strong>
            {fmtNum(vol1.totalSol)} / {fmtNum(vol5.totalSol)} / {fmtNum(vol15.totalSol)} SOL
          </strong>
          <span className="muted">
            buy {fmtNum(vol5.buySol)} · sell {fmtNum(vol5.sellSol)} (5m, observed trades only)
          </span>
        </div>
        <div>
          <span className="stat-label">Trades observed</span>
          <strong>{token.trades.length}</strong>
          <span className="muted">
            {vol5.buys} buys / {vol5.sells} sells in 5m
          </span>
        </div>
      </div>

      <div className="curve-block">
        <div className="curve-head">
          <span>Bonding curve progress {token.bondingEstimated ? '(standard-curve estimate)' : ''}</span>
          <strong>{fmtPct(token.bondingProgress)}</strong>
        </div>
        <div
          className="progress progress-large"
          role="progressbar"
          aria-valuenow={Math.round((token.bondingProgress ?? 0) * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span
            className="progress-fill"
            style={{ width: `${Math.round((token.bondingProgress ?? 0) * 100)}%` }}
          />
        </div>
        <p className="muted small">
          Virtual tokens in curve: {fmtNum(token.vTokensInBondingCurve)} · virtual quote:{' '}
          {fmtNum(token.vQuoteInBondingCurve)}
        </p>
      </div>

      <div className="spark-block">
        <span className="stat-label">Market cap history (SOL, this session)</span>
        {points ? (
          <svg viewBox="0 0 320 72" className="sparkline" role="img" aria-label="Market cap sparkline">
            <polyline points={points} fill="none" strokeWidth="2" />
          </svg>
        ) : (
          <p className="muted small">Not enough samples yet.</p>
        )}
      </div>

      <div className="liquidity-block">
        <h3>PumpSwap liquidity</h3>
        {token.pool ? (
          <ul className="kv">
            <li>
              <span>Pool</span>
              <code>{shortAddr(token.pool, 8, 8)}</code>
            </li>
            <li>
              <span>Base reserves</span>
              <strong>{fmtNum(token.poolBaseReserves)}</strong>
            </li>
            <li>
              <span>Quote reserves</span>
              <strong>{fmtNum(token.poolQuoteReserves)}</strong>
            </li>
            <li>
              <span>Effective quote reserves</span>
              <strong>{fmtNum(token.poolEffectiveQuoteReserves)}</strong>
            </li>
            <li>
              <span>Estimated liquidity</span>
              <strong>{fmtUsd(liquidityUsd)}</strong>
            </li>
          </ul>
        ) : (
          <p className="muted small">No PumpSwap pool observed yet for this token.</p>
        )}
        <p className="muted small">
          Estimate = 2 × effective quote reserves × SOL price. It approximates pool depth and is
          not a guaranteed TVL figure.
        </p>
      </div>

      <div className="lifecycle-block">
        <h3>Lifecycle</h3>
        {token.lifecycle.length === 0 ? (
          <p className="muted small">No lifecycle events observed yet.</p>
        ) : (
          <ol className="timeline">
            {token.lifecycle.map((entry, index) => (
              <li key={`${entry.kind}-${index}`}>
                <span className="timeline-dot" aria-hidden="true" />
                <div>
                  <strong>{entry.detail}</strong>
                  <span className="muted">
                    {' '}
                    · {entry.kind} · {fmtTime(entry.at)}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
