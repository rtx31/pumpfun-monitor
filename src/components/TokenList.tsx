import { useMemo, useState } from 'react';
import { fmtAge, fmtNum, fmtPct, fmtSol, fmtUsd, shortAddr } from '../lib/format';
import { rollingVolume } from '../lib/metrics';
import type { TokenState } from '../lib/types';

export function TokenAvatar({ token, size = 34 }: { token: TokenState; size?: number }) {
  const [failed, setFailed] = useState(false);
  if (token.imageUrl && !failed) {
    return (
      <img
        className="avatar"
        style={{ width: size, height: size }}
        src={token.imageUrl}
        alt=""
        loading="lazy"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="avatar avatar-fallback" style={{ width: size, height: size }} aria-hidden="true">
      {token.symbol.slice(0, 2).toUpperCase()}
    </span>
  );
}

type SortKey = 'newest' | 'mcap' | 'volume' | 'progress' | 'activity';
type StatusFilter = 'all' | 'bonding' | 'complete' | 'pumpswap';

interface Props {
  tokens: TokenState[];
  selectedMint: string | null;
  onSelect: (mint: string) => void;
  watchlist: Set<string>;
  onToggleWatch: (mint: string) => void;
  trackedMints: Set<string>;
  solPriceUsd: number | null;
  now: number;
}

export function TokenList({
  tokens,
  selectedMint,
  onSelect,
  watchlist,
  onToggleWatch,
  trackedMints,
  solPriceUsd,
  now,
}: Props) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [minMcap, setMinMcap] = useState('');
  const [minVolume, setMinVolume] = useState('');
  const [minProgress, setMinProgress] = useState('');
  const [onlyWatchlist, setOnlyWatchlist] = useState(false);
  const [sort, setSort] = useState<SortKey>('newest');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const enriched = tokens.map((token) => ({
      token,
      vol5: rollingVolume(token.trades, 5 * 60_000, now),
    }));
    const filtered = enriched.filter(({ token, vol5 }) => {
      if (onlyWatchlist && !watchlist.has(token.mint)) return false;
      if (status !== 'all' && token.status !== status) return false;
      if (
        q &&
        !`${token.name} ${token.symbol} ${token.mint}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (minMcap && (token.marketCapSol ?? 0) < Number(minMcap)) return false;
      if (minVolume && vol5.totalSol < Number(minVolume)) return false;
      if (minProgress && (token.bondingProgress ?? 0) * 100 < Number(minProgress)) return false;
      return true;
    });
    filtered.sort((a, b) => {
      switch (sort) {
        case 'mcap':
          return (b.token.marketCapSol ?? 0) - (a.token.marketCapSol ?? 0);
        case 'volume':
          return b.vol5.totalSol - a.vol5.totalSol;
        case 'progress':
          return (b.token.bondingProgress ?? 0) - (a.token.bondingProgress ?? 0);
        case 'activity':
          return b.token.lastEventAt - a.token.lastEventAt;
        default:
          return b.token.createdAt - a.token.createdAt;
      }
    });
    return filtered.slice(0, 120);
  }, [tokens, search, status, minMcap, minVolume, minProgress, onlyWatchlist, sort, watchlist, now]);

  return (
    <section className="panel token-panel" aria-label="New token feed">
      <div className="panel-head">
        <h2>Token feed</h2>
        <span className="muted">{rows.length} shown</span>
      </div>

      <div className="filters">
        <label className="filter-search">
          <span className="sr-only">Search tokens</span>
          <input
            type="search"
            placeholder="Search name, symbol, mint…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="all">All</option>
            <option value="bonding">Bonding</option>
            <option value="complete">Complete</option>
            <option value="pumpswap">PumpSwap</option>
          </select>
        </label>
        <label>
          Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="newest">Newest</option>
            <option value="activity">Last activity</option>
            <option value="mcap">Market cap</option>
            <option value="volume">Volume 5m</option>
            <option value="progress">Curve progress</option>
          </select>
        </label>
        <label>
          Min mcap (SOL)
          <input inputMode="decimal" value={minMcap} onChange={(e) => setMinMcap(e.target.value)} placeholder="0" />
        </label>
        <label>
          Min vol 5m (SOL)
          <input inputMode="decimal" value={minVolume} onChange={(e) => setMinVolume(e.target.value)} placeholder="0" />
        </label>
        <label>
          Min progress %
          <input inputMode="decimal" value={minProgress} onChange={(e) => setMinProgress(e.target.value)} placeholder="0" />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={onlyWatchlist}
            onChange={(e) => setOnlyWatchlist(e.target.checked)}
          />
          Watchlist only
        </label>
      </div>

      <div className="token-list" role="list">
        {rows.length === 0 && (
          <p className="empty">
            No tokens match yet. In live mode new launches appear here as they are observed;
            switch to DEMO mode in Settings to explore with simulated data.
          </p>
        )}
        {rows.map(({ token, vol5 }) => {
          const tracked = trackedMints.has(token.mint);
          const watched = watchlist.has(token.mint);
          return (
            <article
              key={token.mint}
              role="listitem"
              className={`token-row ${selectedMint === token.mint ? 'selected' : ''}`}
            >
              <button
                type="button"
                className="token-main"
                onClick={() => onSelect(token.mint)}
                aria-pressed={selectedMint === token.mint}
              >
                <TokenAvatar token={token} />
                <span className="token-id">
                  <span className="token-name">
                    {token.symbol} <span className="muted">{token.name}</span>
                  </span>
                  <span className="token-sub">
                    {shortAddr(token.mint)} · {fmtAge(token.createdAt, now)} old · creator{' '}
                    {shortAddr(token.creator)}
                  </span>
                  <span className="badges">
                    <span className={`badge status-${token.status}`}>{token.status}</span>
                    <span className={`badge ${tracked ? 'badge-live' : 'badge-snapshot'}`}>
                      {tracked ? 'live-tracked' : 'snapshot'}
                    </span>
                    {!token.quoteResolved && <span className="badge badge-warn">quote unresolved</span>}
                  </span>
                </span>
                <span className="token-nums">
                  <span>
                    {fmtSol(token.marketCapSol)}
                    <span className="muted">
                      {' '}
                      {solPriceUsd && token.marketCapSol
                        ? fmtUsd(token.marketCapSol * solPriceUsd)
                        : ''}
                    </span>
                  </span>
                  <span className="muted">
                    vol5 {fmtNum(vol5.totalSol)} SOL · {vol5.trades} trades
                  </span>
                  <span className="progress" aria-label={`Bonding curve ${fmtPct(token.bondingProgress)}`}>
                    <span
                      className="progress-fill"
                      style={{ width: `${Math.round((token.bondingProgress ?? 0) * 100)}%` }}
                    />
                  </span>
                  <span className="muted">
                    curve {fmtPct(token.bondingProgress)}
                    {token.bondingEstimated ? ' (est.)' : ''}
                  </span>
                </span>
              </button>
              <button
                type="button"
                className={`watch-btn ${watched ? 'active' : ''}`}
                onClick={() => onToggleWatch(token.mint)}
                aria-label={watched ? `Remove ${token.symbol} from watchlist` : `Add ${token.symbol} to watchlist`}
                title={watched ? 'Remove from watchlist' : 'Add to watchlist'}
              >
                {watched ? '★' : '☆'}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
