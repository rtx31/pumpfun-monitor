import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { evaluateAlerts, type CooldownMap } from './lib/alerts';
import { DemoSimulator } from './lib/demo';
import { FeedClient, fetchSolPrice, prioritizeSubscriptions, type SolPrice } from './lib/feed';
import { fmtNum, fmtTime, fmtUsd, imageFromMetadata, safeImageUrl } from './lib/format';
import { applyEvent, emptyState, type MonitorState } from './lib/store';
import {
  loadAlertSettings,
  loadAppSettings,
  loadWatchlist,
  saveAlertSettings,
  saveAppSettings,
  saveWatchlist,
} from './lib/storage';
import type {
  AlertSettings,
  AppSettings,
  ConnectionStatus,
  NormalizedEvent,
  ProviderId,
  TriggeredAlert,
} from './lib/types';
import { TokenList } from './components/TokenList';
import { TokenDetail } from './components/TokenDetail';
import {
  AlertPanel,
  DataQualityPanel,
  MigrationPanel,
  SettingsPanel,
  TradeFeed,
  WatchlistPanel,
} from './components/Panels';

const API_KEY = (import.meta.env.VITE_PUMPDEV_API_KEY as string | undefined)?.trim() || undefined;
const ENV_PROVIDER = (import.meta.env.VITE_DEFAULT_PROVIDER as string | undefined) === 'pumpportal'
  ? 'pumpportal'
  : 'pumpdev';
const ENV_CAP = Number(import.meta.env.VITE_SUBSCRIPTION_CAP ?? 5);

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const loaded = loadAppSettings({
      provider: ENV_PROVIDER as ProviderId,
      mode: 'live',
      subscriptionCap: Number.isFinite(ENV_CAP) && ENV_CAP > 0 ? ENV_CAP : 5,
    });
    // Deep link for evaluators: ?mode=demo opens the labelled simulator.
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'demo') loaded.mode = 'demo';
    if (params.get('mode') === 'live') loaded.mode = 'live';
    return loaded;
  });
  const [alertSettings, setAlertSettings] = useState<AlertSettings>(() => loadAlertSettings());
  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist());
  const [state, setState] = useState<MonitorState>(() => emptyState());
  const [selectedMint, setSelectedMint] = useState<string | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [statusDetail, setStatusDetail] = useState<string | undefined>();
  const [solPrice, setSolPrice] = useState<SolPrice | null>(null);
  const [alerts, setAlerts] = useState<TriggeredAlert[]>([]);
  const [trackedMints, setTrackedMints] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now());

  const stateRef = useRef(state);
  stateRef.current = state;
  const alertSettingsRef = useRef(alertSettings);
  alertSettingsRef.current = alertSettings;
  const cooldownsRef = useRef<CooldownMap>(new Map());
  const feedRef = useRef<FeedClient | null>(null);
  const metadataFetchedRef = useRef<Set<string>>(new Set());

  // 1s ticker for ages / stale indicators.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => saveWatchlist(watchlist), [watchlist]);
  useEffect(() => saveAlertSettings(alertSettings), [alertSettings]);
  useEffect(() => saveAppSettings(settings), [settings]);

  const handleEvent = useCallback((event: NormalizedEvent) => {
    const result = applyEvent(stateRef.current, event);
    stateRef.current = result.state;
    setState(result.state);
    if (result.duplicate || !result.token) return;

    const fired = evaluateAlerts(
      result.token,
      result.trade,
      result.migrated,
      result.completed,
      alertSettingsRef.current,
      cooldownsRef.current,
      event.receivedAt,
    );
    if (fired.length > 0) {
      setAlerts((prev) => [...fired, ...prev].slice(0, 100));
      if (
        alertSettingsRef.current.browserNotifications &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        for (const alert of fired) {
          new Notification(`Pump monitor: ${alert.symbol}`, { body: alert.reason });
        }
      }
    }

    // Best-effort token image from metadata JSON (https/ipfs only, parsed as
    // data, never rendered as HTML).
    const token = result.token;
    if (
      event.kind === 'create' &&
      token.uri &&
      !metadataFetchedRef.current.has(token.mint)
    ) {
      metadataFetchedRef.current.add(token.mint);
      const metadataUrl = safeImageUrl(token.uri);
      if (metadataUrl) {
        fetch(metadataUrl)
          .then((res) => (res.ok ? res.json() : null))
          .then((metadata) => {
            const image = imageFromMetadata(metadata);
            if (!image) return;
            const current = stateRef.current.tokens.get(token.mint);
            if (!current || current.imageUrl === image) return;
            const tokens = new Map(stateRef.current.tokens);
            tokens.set(token.mint, { ...current, imageUrl: image });
            const next = { ...stateRef.current, tokens };
            stateRef.current = next;
            setState(next);
          })
          .catch(() => undefined);
      }
    }
  }, []);

  // Feed lifecycle: rebuild on provider/mode/cap change, clearing session data
  // so live and demo data never mix.
  useEffect(() => {
    setState(emptyState());
    stateRef.current = emptyState();
    setAlerts([]);
    cooldownsRef.current = new Map();
    metadataFetchedRef.current = new Set();
    setSelectedMint(null);
    setStatusDetail(undefined);

    if (settings.mode === 'demo') {
      setStatus('live');
      const simulator = new DemoSimulator(handleEvent);
      simulator.start();
      return () => simulator.stop();
    }

    const feed = new FeedClient(
      {
        provider: settings.provider,
        apiKey: settings.provider === 'pumpdev' ? API_KEY : undefined,
        subscriptionCap: settings.subscriptionCap,
      },
      {
        onEvent: handleEvent,
        onStatus: (nextStatus, detail) => {
          setStatus(nextStatus);
          setStatusDetail(detail);
        },
      },
    );
    feedRef.current = feed;
    feed.start();
    return () => {
      feed.stop();
      feedRef.current = null;
    };
  }, [settings.mode, settings.provider, settings.subscriptionCap, handleEvent]);

  // SOL/USD price, polled sparingly (keyless tier is rate-limited).
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const price = await fetchSolPrice();
      if (!cancelled && price) setSolPrice(price);
    };
    void load();
    const timer = setInterval(load, 45_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const tokens = useMemo(() => [...state.tokens.values()], [state.tokens]);
  const watchlistSet = useMemo(() => new Set(watchlist), [watchlist]);

  // Subscription manager: watchlist first, then selected, then most active.
  const desiredTracked = useMemo(() => {
    const active = [...tokens]
      .sort((a, b) => b.lastEventAt - a.lastEventAt)
      .map((t) => t.mint);
    return prioritizeSubscriptions(watchlist, selectedMint, active, settings.subscriptionCap);
  }, [tokens, watchlist, selectedMint, settings.subscriptionCap]);

  const desiredKey = desiredTracked.join(',');
  useEffect(() => {
    // Report only subscriptions that can actually deliver trades. PumpPortal
    // without an API key cannot subscribe to token trades, so its tokens stay
    // snapshot-only and must not be labelled live-tracked.
    const canTrackTrades =
      settings.mode === 'demo' || settings.provider === 'pumpdev';
    setTrackedMints(canTrackTrades ? desiredTracked : []);
    feedRef.current?.setTrackedMints(desiredTracked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desiredKey, settings.mode, settings.provider]);

  const trackedSet = useMemo(() => new Set(trackedMints), [trackedMints]);
  const selectedToken = selectedMint ? state.tokens.get(selectedMint) ?? null : null;

  const toggleWatch = useCallback((mint: string) => {
    setWatchlist((prev) =>
      prev.includes(mint) ? prev.filter((m) => m !== mint) : [mint, ...prev],
    );
  }, []);

  const addWatchMint = useCallback((mint: string) => {
    setWatchlist((prev) => (prev.includes(mint) ? prev : [mint, ...prev]));
    setSelectedMint(mint);
  }, []);

  const isDemo = settings.mode === 'demo';
  const displayStatus: ConnectionStatus = isDemo ? 'live' : status;
  const stale =
    !isDemo &&
    (status === 'stale' ||
      (state.lastEventAt !== null && now - state.lastEventAt > 45_000 && status === 'live'));

  const stats = useMemo(() => {
    const bonding = tokens.filter((t) => t.status === 'bonding').length;
    const pumpswap = tokens.filter((t) => t.status === 'pumpswap').length;
    const volume5 = state.trades
      .filter((t) => t.at > now - 5 * 60_000 && t.quoteAmount !== null)
      .reduce((sum, t) => sum + (t.quoteAmount ?? 0), 0);
    return { bonding, pumpswap, volume5 };
  }, [tokens, state.trades, now]);

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ◉
          </span>
          <div>
            <h1>Pump.fun Monitor</h1>
            <p>Launches · bonding curves · PumpSwap liquidity</p>
          </div>
        </div>
        <div className="topbar-status">
          <span className={`mode-badge ${isDemo ? 'mode-demo' : stale ? 'mode-stale' : 'mode-live'}`}>
            {isDemo ? 'DEMO — simulated data' : stale ? 'STALE' : displayStatus.toUpperCase()}
          </span>
          <span className="muted">
            {isDemo
              ? 'Local simulator'
              : settings.provider === 'pumpdev'
                ? `PumpDev ${API_KEY ? '(API key)' : '(anonymous)'}`
                : 'PumpPortal (fallback)'}
          </span>
          <span className="sol-price">
            SOL {solPrice ? fmtUsd(solPrice.usd) : '—'}
            {solPrice && <span className="muted"> · {fmtTime(solPrice.fetchedAt)}</span>}
          </span>
        </div>
      </header>

      {isDemo && (
        <div className="demo-banner" role="note">
          DEMO MODE: every token, trade and migration below is simulated locally for evaluation.
          Switch to Live feed in Settings for real pump.fun data.
        </div>
      )}
      {!isDemo && stale && (
        <div className="stale-banner" role="alert">
          Feed is stale — no events recently. The client reconnects automatically with backoff;
          figures below may be out of date.
        </div>
      )}

      <section className="stats-strip" aria-label="Session statistics">
        <div>
          <span className="stat-label">Tokens seen</span>
          <strong>{tokens.length}</strong>
        </div>
        <div>
          <span className="stat-label">Bonding</span>
          <strong>{stats.bonding}</strong>
        </div>
        <div>
          <span className="stat-label">On PumpSwap</span>
          <strong>{stats.pumpswap}</strong>
        </div>
        <div>
          <span className="stat-label">Observed volume 5m</span>
          <strong>{fmtNum(stats.volume5)} SOL</strong>
        </div>
        <div>
          <span className="stat-label">Migrations</span>
          <strong>{state.migrations.length}</strong>
        </div>
        <div>
          <span className="stat-label">Alerts</span>
          <strong>{alerts.length}</strong>
        </div>
      </section>

      <main className="layout">
        <TokenList
          tokens={tokens}
          selectedMint={selectedMint}
          onSelect={setSelectedMint}
          watchlist={watchlistSet}
          onToggleWatch={toggleWatch}
          trackedMints={trackedSet}
          solPriceUsd={solPrice?.usd ?? null}
          now={now}
        />

        <div className="column">
          <TokenDetail
            token={selectedToken}
            solPriceUsd={solPrice?.usd ?? null}
            now={now}
            tracked={selectedMint ? trackedSet.has(selectedMint) : false}
          />
          <TradeFeed trades={state.trades} selectedMint={selectedMint} onSelect={setSelectedMint} />
        </div>

        <div className="column">
          <DataQualityPanel
            quality={{
              providerLabel: isDemo
                ? 'DEMO simulator (local)'
                : settings.provider === 'pumpdev'
                  ? 'PumpDev WebSocket'
                  : 'PumpPortal WebSocket',
              tierLabel: isDemo
                ? 'n/a'
                : settings.provider === 'pumpdev'
                  ? API_KEY
                    ? 'free key · 25 subs · 50k msgs/mo'
                    : 'anonymous · 5 subs · 1k trade msgs/mo/IP'
                  : 'free launches + migrations; trades need paid key',
              status: displayStatus,
              statusDetail,
              lastEventAt: state.lastEventAt,
              eventCount: state.eventCount,
              duplicateCount: state.duplicateCount,
              trackedCount: trackedMints.length,
              subscriptionCap: settings.subscriptionCap,
              solPriceAt: solPrice?.fetchedAt ?? null,
              now,
            }}
          />
          <MigrationPanel migrations={state.migrations} onSelect={setSelectedMint} now={now} />
          <WatchlistPanel
            watchlist={watchlist}
            tokens={state.tokens}
            trackedMints={trackedSet}
            onToggleWatch={toggleWatch}
            onSelect={setSelectedMint}
            onAddMint={addWatchMint}
          />
          <AlertPanel
            settings={alertSettings}
            onChange={setAlertSettings}
            alerts={alerts}
            onClear={() => setAlerts([])}
            onSelect={setSelectedMint}
          />
          <SettingsPanel settings={settings} onChange={setSettings} hasApiKey={Boolean(API_KEY)} />
        </div>
      </main>

      <footer className="footer">
        <p>
          Data: PumpDev / PumpPortal WebSockets and Jupiter SOL price. Bonding progress is a
          standard-curve estimate; liquidity is approximated from pool reserves. Observed volume
          only covers trades this client received. Not financial advice.
        </p>
      </footer>
    </div>
  );
}
