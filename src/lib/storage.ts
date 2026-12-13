import {
  DEFAULT_ALERT_SETTINGS,
  type AlertSettings,
  type AppSettings,
} from './types';

const WATCHLIST_KEY = 'pumpfun-monitor:watchlist';
const ALERTS_KEY = 'pumpfun-monitor:alert-settings';
const SETTINGS_KEY = 'pumpfun-monitor:settings';

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable (private mode); the app still works.
  }
}

export function loadWatchlist(): string[] {
  const value = readJson<unknown>(WATCHLIST_KEY);
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export function saveWatchlist(mints: string[]): void {
  writeJson(WATCHLIST_KEY, mints);
}

export function loadAlertSettings(): AlertSettings {
  const value = readJson<Partial<AlertSettings>>(ALERTS_KEY);
  return { ...DEFAULT_ALERT_SETTINGS, ...(value ?? {}) };
}

export function saveAlertSettings(settings: AlertSettings): void {
  writeJson(ALERTS_KEY, settings);
}

export function loadAppSettings(defaults: AppSettings): AppSettings {
  const value = readJson<Partial<AppSettings>>(SETTINGS_KEY);
  return { ...defaults, ...(value ?? {}) };
}

export function saveAppSettings(settings: AppSettings): void {
  writeJson(SETTINGS_KEY, settings);
}
