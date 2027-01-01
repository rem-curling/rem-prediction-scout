// Rem Prediction Scout — live bot for predicted-predictions-week-01.
//
// Strategy in one paragraph: the score is annualized MPPM at gamma = 10,
// which punishes variance roughly five times as hard as it rewards mean
// return. So this bot does the opposite of a lottery ticket: it buys the
// *favorite* side of many liquid binary contracts (ask roughly 0.72-0.94),
// one position per event, each position a few hundred paper dollars on a
// $100k account, and holds. The favorite-longshot bias documented across
// prediction markets means favorites are, on average, priced a little
// cheap and longshots a little dear; a diversified basket of favorites
// harvests that small edge while diversification keeps the daily equity
// path smooth enough for gamma = 10. No leverage exists on predicted.gg
// prediction contracts anyway: every position is paid in full, and the
// most it can lose is its purchase price.
//
// Prices come from Polymarket's public gamma + CLOB APIs (predicted.gg
// itself serves no market data). Orders go to predicted.gg with
// asset_class "prediction" and client_order_id "mf1.<commit8>.<n>".
//
// Environment:
//   CT_API_KEY        predicted.gg agent key (required for --live and
//                     for the instrument list; never commit it)
//   RACE_COMMIT8      first 8 hex chars of the submitted commit (live)
//   PREDICTED_API_URL default https://predicted.gg
//   ORDER_USD         paper dollars per position, default 450
//   MAX_POSITIONS     basket size cap, default 18
//   MAX_PER_THEME     positions sharing one slug theme, default 2
//   MAX_EXPOSURE_FRAC total basket cap as equity fraction, default 0.12
//   MIN_ASK/MAX_ASK   favorite price band, default 0.70 / 0.96
//   MAX_SPREAD        widest acceptable book spread, default 0.02
//   MIN_VOLUME_24H    Polymarket 24h volume floor, default 10000
//   MIN_HOURS_TO_END  contract must end at least this far out, default 12
//   MAX_DAYS_TO_END   contract must end within this many days, default 400
//   SEQ_START         first order counter n, default 1 (raise on reruns)
//   EXCLUDE           comma-separated slug substrings to skip
//
// Usage: node bot.mjs          dry-run scan, prints the ranked basket
//        node bot.mjs --live   place the orders on predicted.gg

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const cfg = {
  base: (process.env.PREDICTED_API_URL ?? 'https://predicted.gg').replace(/\/+$/, ''),
  apiKey: process.env.CT_API_KEY?.trim() || '',
  commit8: (process.env.RACE_COMMIT8 ?? '').trim().toLowerCase(),
  orderUsd: num('ORDER_USD', 450),
  maxPositions: Math.floor(num('MAX_POSITIONS', 18)),
  maxPerTheme: Math.floor(num('MAX_PER_THEME', 2)),
  maxExposureFrac: num('MAX_EXPOSURE_FRAC', 0.12),
  minAsk: num('MIN_ASK', 0.70),
  maxAsk: num('MAX_ASK', 0.96),
  maxSpread: num('MAX_SPREAD', 0.02),
  minVolume: num('MIN_VOLUME_24H', 10_000),
  minHoursToEnd: num('MIN_HOURS_TO_END', 12),
  maxDaysToEnd: num('MAX_DAYS_TO_END', 400),
  seqStart: Math.floor(num('SEQ_START', 1)),
  exclude: (process.env.EXCLUDE ?? 'updown,up-or-down,5m,15m')
    .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  live: process.argv.includes('--live'),
};

function num(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

async function getJson(url, init = {}) {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(30_000),
    headers: { accept: 'application/json', ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${new URL(url).host}${new URL(url).pathname}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

function authed(path, init = {}) {
  return getJson(`${cfg.base}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${cfg.apiKey}`,
      ...(init.headers ?? {}),
    },
  });
}

// predicted.gg names a Polymarket contract after the market slug:
// uppercased, non-alphanumerics folded to "_", plus "_YES.POLYMARKET" or
// "_NO.POLYMARKET", capped at 64 chars with a hash tail when truncated.
export function contractSymbol(slug, side, token) {
  const suffix = `_${side}.POLYMARKET`;
  let stem = slug.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const room = 64 - suffix.length;
  if (stem.length > room) {
    const tag = createHash('sha256').update(`${stem}:${token}`).digest('hex').slice(0, 8).toUpperCase();
    stem = `${stem.slice(0, room - 9).replace(/_+$/, '')}_${tag}`;
  }
  return stem + suffix;
}

// Every open, tradable prediction symbol predicted.gg will accept.
async function listedSymbols() {
  const symbols = new Set();
  let cursor = '';
  do {
    const page = await authed(
      `/v1/instruments?asset_class=prediction&resolution_status=open&limit=500` +
      (cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''),
    );
    for (const item of page.items ?? []) {
      if (item.tradable && !item.close_only) symbols.add(item.symbol);
    }
    cursor = page.has_more ? page.next_cursor : '';
  } while (cursor);
  return symbols;
}

// Polymarket's most-traded active markets, a few pages deep.
async function gammaMarkets(pages = 10) {
  const markets = [];
  for (let page = 0; page < pages; page++) {
    const batch = await getJson(
      'https://gamma-api.polymarket.com/markets?active=true&closed=false' +
      `&order=volume24hr&ascending=false&limit=100&offset=${page * 100}`,
    );
    markets.push(...batch);
    if (batch.length < 100) break;
  }
  return markets;
}

const asList = (v) => (Array.isArray(v) ? v : JSON.parse(v || '[]'));

// Best bid/ask and ask-side depth for a batch of CLOB tokens.
async function books(tokens) {
  const out = new Map();
  for (let i = 0; i < tokens.length; i += 100) {
    const chunk = tokens.slice(i, i + 100);
    const docs = await getJson('https://clob.polymarket.com/books', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(chunk.map((token_id) => ({ token_id }))),
    });
    for (const doc of docs) {
      const bids = (doc.bids ?? []).map((l) => [Number(l.price), Number(l.size)]);
      const asks = (doc.asks ?? []).map((l) => [Number(l.price), Number(l.size)]);
      if (!bids.length || !asks.length) continue;
      const bid = Math.max(...bids.map(([p]) => p));
      const ask = Math.min(...asks.map(([p]) => p));
      const askDepthUsd = asks
        .filter(([p]) => p <= ask + 0.01)
        .reduce((sum, [p, s]) => sum + p * s, 0);
      out.set(doc.asset_id, { bid, ask, spread: ask - bid, askDepthUsd });
    }
  }
  return out;
}

// Assumed favorite-longshot edge: true probability sits a little above
// the price for favorites, scaled by how far the price is from a coin
// flip. Deliberately modest; it only ranks candidates, it does not size.
function edgeEstimate(ask, spread) {
  const bias = 0.035 * (ask - 0.5);
  return bias - spread / 2;
}

function rankScore(c) {
  const variance = c.ask * (1 - c.ask);
  const liquidity = Math.min(1, Math.log10(Math.max(c.volume24h, 1)) / 6);
  return (edgeEstimate(c.ask, c.spread) / Math.sqrt(variance)) * (0.5 + 0.5 * liquidity);
}

async function scan() {
  const [listed, markets] = await Promise.all([listedSymbols(), gammaMarkets()]);
  const now = Date.now();
  const candidates = [];

  for (const m of markets) {
    if (!m.slug || cfg.exclude.some((x) => m.slug.toLowerCase().includes(x))) continue;
    const volume24h = Number(m.volume24hr) || 0;
    if (volume24h < cfg.minVolume) continue;
    const endsAt = Date.parse(m.endDate);
    if (!Number.isFinite(endsAt)) continue;
    const hoursToEnd = (endsAt - now) / HOUR;
    if (hoursToEnd < cfg.minHoursToEnd || hoursToEnd > cfg.maxDaysToEnd * 24) continue;

    let tokens, prices;
    try {
      tokens = asList(m.version === 'v2' ? m.positionIds : m.clobTokenIds);
      prices = asList(m.outcomePrices).map(Number);
    } catch { continue; }
    if (tokens.length !== 2 || prices.length !== 2) continue;

    // Favorite side only: the outcome the market already believes in.
    const sideIndex = prices[0] >= prices[1] ? 0 : 1;
    const side = sideIndex === 0 ? 'YES' : 'NO';
    const symbol = contractSymbol(m.slug, side, tokens[sideIndex]);
    if (!listed.has(symbol)) continue;

    candidates.push({
      symbol,
      side,
      token: tokens[sideIndex],
      question: m.question ?? m.slug,
      group: m.events?.[0]?.slug ?? m.slug,
      // Slug theme ("israel-x-iran", "us-x-cuba", ...): dated siblings of
      // one story are one correlated bet even across separate events.
      theme: m.slug.toLowerCase().split('-').slice(0, 3).join('-'),
      volume24h,
      endsAt: new Date(endsAt).toISOString(),
      hoursToEnd: Math.round(hoursToEnd),
      gammaPrice: prices[sideIndex],
    });
  }

  const bookMap = await books(candidates.map((c) => c.token));
  const priced = [];
  for (const c of candidates) {
    const book = bookMap.get(c.token);
    if (!book) continue;
    if (book.ask < cfg.minAsk || book.ask > cfg.maxAsk) continue;
    if (book.spread > cfg.maxSpread) continue;
    if (book.askDepthUsd < cfg.orderUsd * 1.5) continue;
    priced.push({ ...c, ...book });
  }

  priced.sort((a, b) => rankScore(b) - rankScore(a));

  // One position per event and at most MAX_PER_THEME per story theme:
  // sibling outcomes and dated ladders of one story are the same bet
  // wearing different hats, and correlation is what gamma=10 hates.
  const basket = [];
  const seenGroups = new Set();
  const themeCount = new Map();
  for (const c of priced) {
    if (seenGroups.has(c.group)) continue;
    if ((themeCount.get(c.theme) ?? 0) >= cfg.maxPerTheme) continue;
    seenGroups.add(c.group);
    themeCount.set(c.theme, (themeCount.get(c.theme) ?? 0) + 1);
    basket.push({ ...c, score: Number(rankScore(c).toFixed(4)) });
    if (basket.length >= cfg.maxPositions) break;
  }
  return basket;
}

async function placeOrders(basket) {
  if (!/^[0-9a-f]{8}$/.test(cfg.commit8)) {
    throw new Error('RACE_COMMIT8 must be the first 8 hex chars of the submitted commit');
  }
  const account = await authed('/v1/account');
  const equity = Number(account.equity);
  const positions = await authed('/v1/positions');
  const held = new Set((positions.items ?? []).filter((p) => Number(p.qty) > 0).map((p) => p.symbol));
  const heldValue = (positions.items ?? []).reduce(
    (sum, p) => sum + Math.abs(Number(p.market_value ?? p.value ?? 0)), 0);

  let budget = equity * cfg.maxExposureFrac - heldValue;
  let seq = cfg.seqStart;
  const results = [];

  for (const c of basket) {
    if (held.has(c.symbol)) { console.log(`skip held ${c.symbol}`); continue; }
    if (budget < cfg.orderUsd) { console.log('exposure cap reached'); break; }
    const clientOrderId = `mf1.${cfg.commit8}.${seq++}`;
    const body = {
      client_order_id: clientOrderId,
      symbol: c.symbol,
      asset_class: 'prediction',
      side: 'buy',
      type: 'market',
      notional: cfg.orderUsd.toFixed(2),
      time_in_force: 'gtc',
    };
    try {
      const accepted = await authed('/v1/orders', { method: 'POST', body: JSON.stringify(body) });
      const order = accepted.order ?? {};
      console.log(
        `${clientOrderId} BUY $${cfg.orderUsd} ${c.symbol} ask=${c.ask} ` +
        `status=${order.status} filled_qty=${order.filled_qty ?? '?'} avg=${order.avg_price ?? order.price ?? '?'}`,
      );
      results.push({ clientOrderId, symbol: c.symbol, status: order.status, filledQty: order.filled_qty });
      budget -= cfg.orderUsd;
    } catch (err) {
      console.error(`${clientOrderId} ${c.symbol} refused: ${err.message}`);
      results.push({ clientOrderId, symbol: c.symbol, status: 'refused', error: err.message });
      if (/429|rate_limited/.test(err.message)) {
        console.error('rate limited; waiting 65s before continuing');
        await new Promise((r) => setTimeout(r, 65_000));
      }
    }
    // Stay well inside the venue's order-rate allowance.
    await new Promise((r) => setTimeout(r, 1200));
  }
  return results;
}

async function main() {
  if (!cfg.apiKey) throw new Error('CT_API_KEY is required');
  const basket = await scan();
  console.log(`basket: ${basket.length} contracts, $${cfg.orderUsd} each`);
  for (const c of basket) {
    console.log(
      `${c.symbol} ask=${c.ask.toFixed(3)} bid=${c.bid.toFixed(3)} spread=${c.spread.toFixed(3)} ` +
      `vol24h=$${Math.round(c.volume24h)} ends=${c.endsAt} (${c.hoursToEnd}h) score=${c.score} :: ${c.question}`,
    );
  }
  if (!cfg.live) {
    console.log('dry run only; pass --live to place orders');
    return;
  }
  const results = await placeOrders(basket);
  const filled = results.filter((r) => Number(r.filledQty) > 0).length;
  console.log(`orders sent=${results.length} with fills=${filled}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
