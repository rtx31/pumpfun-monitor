export function fmtNum(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(digits)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(digits)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(digits)}K`;
  if (abs >= 1) return value.toFixed(digits);
  if (abs === 0) return '0';
  return value.toPrecision(2);
}

export function fmtSol(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `${fmtNum(value)} SOL`;
}

export function fmtUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return `$${fmtNum(value)}`;
}

export function fmtPct(fraction: number | null | undefined): string {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return '—';
  return `${(fraction * 100).toFixed(1)}%`;
}

export function shortAddr(addr: string | undefined, head = 4, tail = 4): string {
  if (!addr) return '—';
  if (addr.length <= head + tail + 1) return addr;
  return `${addr.slice(0, head)}…${addr.slice(-tail)}`;
}

export function fmtAge(fromMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.floor((nowMs - fromMs) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ${min % 60}m`;
  return `${Math.floor(hr / 24)}d`;
}

export function fmtTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/**
 * Validate a metadata image/URI before rendering. Only https and ipfs
 * (rewritten to a public gateway) are allowed; anything else is rejected so
 * token metadata can never inject markup or unsafe schemes.
 */
export function safeImageUrl(uri: string | undefined): string | undefined {
  if (!uri) return undefined;
  const trimmed = uri.trim();
  if (trimmed.startsWith('ipfs://')) {
    const path = trimmed.slice('ipfs://'.length).replace(/^ipfs\//, '');
    if (!path || path.includes('..')) return undefined;
    return `https://ipfs.io/ipfs/${path}`;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'https:') return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

/** Extract an image URL from a token metadata JSON document, safely. */
export function imageFromMetadata(metadata: unknown): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const image = (metadata as Record<string, unknown>).image;
  return typeof image === 'string' ? safeImageUrl(image) : undefined;
}

export function isValidMint(value: string): boolean {
  // Base58, 32-44 chars (Solana public keys).
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value.trim());
}
