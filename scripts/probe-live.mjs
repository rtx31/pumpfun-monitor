#!/usr/bin/env node
/**
 * Live-feed probe (development tool, not part of the browser bundle).
 *
 * Connects to a provider WebSocket, subscribes to new tokens, prints a
 * summary of what actually arrived, then briefly subscribes to trades for
 * the first observed mint. Uses HTTPS_PROXY/HTTP_PROXY when present because
 * some sandboxed networks only allow egress through a proxy.
 *
 * Usage: node scripts/probe-live.mjs [pumpdev|pumpportal] [seconds]
 */
import WebSocket from 'ws';
import { HttpsProxyAgent } from 'https-proxy-agent';

const provider = process.argv[2] ?? 'pumpdev';
const seconds = Number(process.argv[3] ?? 25);
const endpoints = {
  pumpdev: 'wss://pumpdev.io/ws',
  pumpportal: 'wss://pumpportal.fun/api/data',
};
const url = endpoints[provider];
if (!url) {
  console.error(`Unknown provider "${provider}". Use pumpdev or pumpportal.`);
  process.exit(2);
}

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY;
const options = proxy ? { agent: new HttpsProxyAgent(proxy) } : {};

const counts = {};
let firstCreate = null;
let tradeSubscribedFor = null;
let total = 0;

console.log(`Connecting to ${url} (${provider})${proxy ? ' via proxy' : ' directly'} for ${seconds}s…`);
const ws = new WebSocket(url, options);

const deadline = setTimeout(() => finish('timeout'), seconds * 1000);

function finish(reason) {
  clearTimeout(deadline);
  console.log(`\nFinished (${reason}). Total messages: ${total}`);
  console.log('By txType:', JSON.stringify(counts));
  if (firstCreate) {
    console.log('First create event (selected fields):');
    console.log(
      JSON.stringify(
        {
          txType: firstCreate.txType,
          mint: firstCreate.mint,
          name: firstCreate.name,
          symbol: firstCreate.symbol,
          quoteMint: firstCreate.quoteMint,
          quoteAmount: firstCreate.quoteAmount ?? firstCreate.solAmount ?? null,
          marketCapQuote: firstCreate.marketCapQuote ?? firstCreate.marketCapSol ?? null,
          vTokensInBondingCurve: firstCreate.vTokensInBondingCurve ?? null,
          keys: Object.keys(firstCreate).sort(),
        },
        null,
        2,
      ),
    );
  } else {
    console.log('No create event observed in the window.');
  }
  try {
    ws.close();
  } catch {
    // already closed
  }
  process.exit(total > 0 ? 0 : 1);
}

ws.on('open', () => {
  console.log('Socket open. Subscribing to new tokens…');
  ws.send(JSON.stringify({ method: 'subscribeNewToken' }));
  if (provider === 'pumpportal') {
    ws.send(JSON.stringify({ method: 'subscribeMigration' }));
  }
});

ws.on('message', (raw) => {
  total += 1;
  let event;
  try {
    event = JSON.parse(raw.toString());
  } catch {
    counts['<unparseable>'] = (counts['<unparseable>'] ?? 0) + 1;
    return;
  }
  const kind = event.txType ?? event.type ?? event.method ?? '<ack/other>';
  counts[kind] = (counts[kind] ?? 0) + 1;
  if (kind === 'create' && !firstCreate) {
    firstCreate = event;
    console.log(`First create: ${event.symbol ?? '?'} ${event.mint ?? ''}`);
    if (provider === 'pumpdev' && event.mint && !tradeSubscribedFor) {
      tradeSubscribedFor = event.mint;
      console.log(`Subscribing to trades for ${event.mint}…`);
      ws.send(JSON.stringify({ method: 'subscribeTokenTrade', keys: [event.mint] }));
    }
  }
  if ((kind === 'buy' || kind === 'sell') && counts[kind] === 1) {
    console.log(
      `First ${kind}: mint=${event.mint} quoteAmount=${event.quoteAmount ?? event.solAmount ?? 'null'} source=${event.source ?? 'bonding'}`,
    );
  }
});

ws.on('error', (error) => {
  console.error('WebSocket error:', error.message);
});

ws.on('close', (code, reason) => {
  console.log(`Socket closed: code=${code} reason=${reason?.toString() ?? ''}`);
  if (total === 0) finish('closed with no messages');
});
