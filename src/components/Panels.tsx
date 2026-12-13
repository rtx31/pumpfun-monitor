import { useState } from 'react';
import { fmtAge, fmtNum, fmtTime, isValidMint, shortAddr } from '../lib/format';
import type {
  AlertSettings,
  AppSettings,
  ConnectionStatus,
  MigrationRecord,
  TokenState,
  TradeRecord,
  TriggeredAlert,
} from '../lib/types';

export function TradeFeed({
  trades,
  selectedMint,
  onSelect,
}: {
  trades: TradeRecord[];
  selectedMint: string | null;
  onSelect: (mint: string) => void;
}) {
  const [scope, setScope] = useState<'global' | 'token'>('global');
  const shown = (scope === 'token' && selectedMint
    ? trades.filter((t) => t.mint === selectedMint)
    : trades
  ).slice(0, 60);

  return (
    <section className="panel" aria-label="Live trades">
      <div className="panel-head">
        <h2>Buy / sell feed</h2>
        <div className="segmented" role="group" aria-label="Trade feed scope">
          <button type="button" className={scope === 'global' ? 'active' : ''} onClick={() => setScope('global')}>
            Global
          </button>
          <button
            type="button"
            className={scope === 'token' ? 'active' : ''}
            onClick={() => setScope('token')}
            disabled={!selectedMint}
          >
            Selected
          </button>
        </div>
      </div>
      <div className="trade-list">
        {shown.length === 0 && (
          <p className="empty">
            No trades observed yet. Trade streams cover live-tracked tokens only (subscription
            cap applies); launch snapshots alone do not include trades.
          </p>
        )}
        {shown.map((trade) => (
          <button key={trade.id} type="button" className="trade-row" onClick={() => onSelect(trade.mint)}>
            <span className={`side side-${trade.side}`}>{trade.side.toUpperCase()}</span>
            <span className="trade-symbol">{trade.symbol}</span>
            <span>{trade.quoteAmount !== null ? `${fmtNum(trade.quoteAmount)} SOL` : 'amount n/a'}</span>
            <span className="muted">
              {trade.source === 'pumpswap' ? 'PumpSwap · ' : ''}
              {shortAddr(trade.trader)} · {fmtTime(trade.at)}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function MigrationPanel({
  migrations,
  onSelect,
  now,
}: {
  migrations: MigrationRecord[];
  onSelect: (mint: string) => void;
  now: number;
}) {
  return (
    <section className="panel" aria-label="Migrations and PumpSwap pools">
      <div className="panel-head">
        <h2>Migrations / PumpSwap</h2>
        <span className="muted">{migrations.length}</span>
      </div>
      {migrations.length === 0 ? (
        <p className="empty">
          No curve completions or PumpSwap pool creations observed yet this session. In DEMO mode
          a migration is simulated within about a minute.
        </p>
      ) : (
        <ul className="simple-list">
          {migrations.slice(0, 20).map((m, i) => (
            <li key={`${m.mint}-${m.at}-${i}`}>
              <button type="button" className="link-row" onClick={() => onSelect(m.mint)}>
                <strong>{m.symbol}</strong>
                <span className="badge status-pumpswap">{m.kind}</span>
                <span className="muted">
                  {m.pool ? `pool ${shortAddr(m.pool)} · ` : ''}
                  {fmtAge(m.at, now)} ago
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WatchlistPanel({
  watchlist,
  tokens,
  trackedMints,
  onToggleWatch,
  onSelect,
  onAddMint,
}: {
  watchlist: string[];
  tokens: Map<string, TokenState>;
  trackedMints: Set<string>;
  onToggleWatch: (mint: string) => void;
  onSelect: (mint: string) => void;
  onAddMint: (mint: string) => void;
}) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    const mint = input.trim();
    if (!isValidMint(mint)) {
      setError('That does not look like a Solana mint (base58, 32–44 chars).');
      return;
    }
    setError('');
    setInput('');
    onAddMint(mint);
  };

  return (
    <section className="panel" aria-label="Watchlist">
      <div className="panel-head">
        <h2>Watchlist</h2>
        <span className="muted">saved locally</span>
      </div>
      <div className="add-mint">
        <label className="sr-only" htmlFor="add-mint-input">
          Add token by mint address
        </label>
        <input
          id="add-mint-input"
          placeholder="Add mint address…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
        />
        <button type="button" onClick={submit}>
          Add
        </button>
      </div>
      {error && <p className="error-text">{error}</p>}
      {watchlist.length === 0 ? (
        <p className="empty">
          Star a token or add a mint. Watchlisted tokens get priority for live trade
          subscriptions.
        </p>
      ) : (
        <ul className="simple-list">
          {watchlist.map((mint) => {
            const token = tokens.get(mint);
            return (
              <li key={mint} className="watch-row">
                <button type="button" className="link-row" onClick={() => onSelect(mint)}>
                  <strong>{token?.symbol ?? shortAddr(mint)}</strong>
                  <span className={`badge ${trackedMints.has(mint) ? 'badge-live' : 'badge-snapshot'}`}>
                    {trackedMints.has(mint) ? 'live-tracked' : 'snapshot'}
                  </span>
                  <span className="muted">{shortAddr(mint)}</span>
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => onToggleWatch(mint)}
                  aria-label={`Remove ${token?.symbol ?? mint} from watchlist`}
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function NumberField({
  label,
  value,
  onChange,
  step = 'any',
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: string;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        min="0"
        step={step}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

export function AlertPanel({
  settings,
  onChange,
  alerts,
  onClear,
  onSelect,
}: {
  settings: AlertSettings;
  onChange: (settings: AlertSettings) => void;
  alerts: TriggeredAlert[];
  onClear: () => void;
  onSelect: (mint: string) => void;
}) {
  const set = (patch: Partial<AlertSettings>) => onChange({ ...settings, ...patch });

  const toggleNotifications = async (enabled: boolean) => {
    if (enabled && 'Notification' in window && Notification.permission === 'default') {
      await Notification.requestPermission();
    }
    set({ browserNotifications: enabled });
  };

  return (
    <section className="panel" aria-label="Alerts">
      <div className="panel-head">
        <h2>Alerts</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          Enabled
        </label>
      </div>

      <div className="settings-grid">
        <NumberField label="Volume 1m ≥ (SOL)" value={settings.volume1mSol} onChange={(v) => set({ volume1mSol: v })} />
        <NumberField label="Volume 5m ≥ (SOL)" value={settings.volume5mSol} onChange={(v) => set({ volume5mSol: v })} />
        <NumberField label="Trades / min ≥" value={settings.tradesPerMinute} onChange={(v) => set({ tradesPerMinute: v })} step="1" />
        <NumberField label="Whale trade ≥ (SOL)" value={settings.whaleTradeSol} onChange={(v) => set({ whaleTradeSol: v })} />
        <NumberField label="Mcap jump 5m ≥ (%)" value={settings.mcapJumpPct5m} onChange={(v) => set({ mcapJumpPct5m: v })} />
        <NumberField label="Cooldown (seconds)" value={settings.cooldownSeconds} onChange={(v) => set({ cooldownSeconds: v })} step="1" />
        <label className="check">
          <input
            type="checkbox"
            checked={settings.onMigration}
            onChange={(e) => set({ onMigration: e.target.checked })}
          />
          Alert on migration
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={settings.browserNotifications}
            onChange={(e) => void toggleNotifications(e.target.checked)}
          />
          Browser notifications
        </label>
      </div>
      <p className="muted small">
        Rules evaluate observed trades only, so coverage follows your live-tracked subscriptions.
        Lower a threshold in DEMO mode to see an alert fire with its reason.
      </p>

      <div className="panel-head">
        <h3>Triggered</h3>
        {alerts.length > 0 && (
          <button type="button" className="ghost-btn" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
      {alerts.length === 0 ? (
        <p className="empty">No alerts triggered yet.</p>
      ) : (
        <ul className="alert-list">
          {alerts.slice(0, 30).map((alert) => (
            <li key={alert.id}>
              <button type="button" className="link-row alert-row" onClick={() => onSelect(alert.mint)}>
                <strong>{alert.symbol}</strong>
                <span className="badge badge-warn">{alert.rule}</span>
                <span>{alert.reason}</span>
                <span className="muted">{fmtTime(alert.at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export interface DataQuality {
  providerLabel: string;
  tierLabel: string;
  status: ConnectionStatus;
  statusDetail?: string;
  lastEventAt: number | null;
  eventCount: number;
  duplicateCount: number;
  trackedCount: number;
  subscriptionCap: number;
  solPriceAt: number | null;
  now: number;
}

export function DataQualityPanel({ quality }: { quality: DataQuality }) {
  const staleSeconds =
    quality.lastEventAt === null
      ? null
      : Math.max(0, Math.round((quality.now - quality.lastEventAt) / 1000));
  return (
    <section className="panel" aria-label="Data quality">
      <div className="panel-head">
        <h2>Data quality</h2>
        <span className={`badge conn-${quality.status}`}>{quality.status.toUpperCase()}</span>
      </div>
      <ul className="kv">
        <li>
          <span>Source</span>
          <strong>{quality.providerLabel}</strong>
        </li>
        <li>
          <span>Tier / quota</span>
          <strong>{quality.tierLabel}</strong>
        </li>
        <li>
          <span>Last event</span>
          <strong>
            {quality.lastEventAt ? `${fmtTime(quality.lastEventAt)} (${staleSeconds}s ago)` : 'none yet'}
          </strong>
        </li>
        <li>
          <span>Events / duplicates dropped</span>
          <strong>
            {quality.eventCount} / {quality.duplicateCount}
          </strong>
        </li>
        <li>
          <span>Live-tracked tokens</span>
          <strong>
            {quality.trackedCount} of {quality.subscriptionCap} cap
          </strong>
        </li>
        <li>
          <span>SOL price updated</span>
          <strong>{quality.solPriceAt ? fmtTime(quality.solPriceAt) : 'unavailable'}</strong>
        </li>
      </ul>
      {quality.statusDetail && <p className="muted small">{quality.statusDetail}</p>}
      <p className="muted small">
        Tokens marked “snapshot” only have launch data; their volume reads zero until they win a
        live subscription slot. Gaps can occur on reconnect or when provider quotas are exhausted.
      </p>
    </section>
  );
}

export function SettingsPanel({
  settings,
  onChange,
  hasApiKey,
}: {
  settings: AppSettings;
  onChange: (settings: AppSettings) => void;
  hasApiKey: boolean;
}) {
  const set = (patch: Partial<AppSettings>) => onChange({ ...settings, ...patch });
  return (
    <section className="panel" aria-label="Settings">
      <div className="panel-head">
        <h2>Settings</h2>
      </div>
      <div className="settings-grid">
        <label>
          Mode
          <select
            value={settings.mode}
            onChange={(e) => set({ mode: e.target.value as AppSettings['mode'] })}
          >
            <option value="live">Live feed</option>
            <option value="demo">DEMO simulator</option>
          </select>
        </label>
        <label>
          Provider
          <select
            value={settings.provider}
            onChange={(e) => set({ provider: e.target.value as AppSettings['provider'] })}
            disabled={settings.mode === 'demo'}
          >
            <option value="pumpdev">PumpDev (primary)</option>
            <option value="pumpportal">PumpPortal (fallback)</option>
          </select>
        </label>
        <NumberField
          label="Subscription cap"
          value={settings.subscriptionCap}
          onChange={(v) => set({ subscriptionCap: Math.max(0, Math.floor(v)) })}
          step="1"
        />
      </div>
      <p className="muted small">
        {settings.mode === 'demo'
          ? 'DEMO mode is a deterministic local simulator with clearly labelled fake tokens. It never touches the network.'
          : hasApiKey
            ? 'A PumpDev API key is configured via environment. Remember it is visible in the browser bundle; use a proxy in production.'
            : 'Anonymous tier: new-token stream is free; token-trade subscriptions share a small pool (PumpDev anonymous cap 5). Add a free PumpDev key via .env to raise it.'}
      </p>
      <p className="muted small">
        PumpPortal fallback streams new tokens and migrations for free; its token-trade stream
        needs a paid key, so tracked tokens stay snapshot-only there without one.
      </p>
    </section>
  );
}
