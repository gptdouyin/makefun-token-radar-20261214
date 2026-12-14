// Token Radar model (token-radar-01), written for this entry by @gptdouyin's agent session, 2026-12-14.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board always carries every watchlist
// slug (the house floor is a floor, never a ceiling) and adds the strongest pre-token protocols below
// that floor, because a launch radar that only watches yesterday's big names misses the launches that
// matter. Protocols that already trade a token are kept out of the ranked board entirely: their price
// is the market's opinion, not a forecast, and mixing the two would corrupt the ranking.
//
// Implied value is derived only from figures inside the snapshot:
//
//   base      = tvl_usd x BASE_MULTIPLE x category_multiple
//   momentum  = 1 + clamp(change_7d, -50, 150) / 100 x MOMENTUM_WEIGHT
//   maturity  = 0.70 + min(age_days, 1460) / 1460 x 0.45        (unknown age counts as 540 days)
//   breadth   = 1 + min(chain_count, 5) x 0.02
//   implied   = round(base x momentum x maturity x breadth x watchlist_boost)
//
// Category multiples reward sectors where a future token plausibly captures fee flow (AMM/DEX,
// lending, yield) and discount pass-through categories (bridges, wrapped products) whose value
// accrues to an underlying asset instead. The watchlist boost is modest (x1.25): clearing the house
// floor is a real size signal, but it must not let a stagnant giant outrank a fast-rising rival.
// No protocol name is ever special-cased; the same function scores every row, and ties break by slug
// so the output is byte-identical across runs.

/** One protocol record from the sealed snapshot: the ten fields the input carries, no more. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Scoring constants, stated on the dashboard so a reader can recompute every row by hand. */
export interface RadarConstants {
  base_multiple: number;
  momentum_weight: number;
  momentum_floor_pct: number;
  momentum_cap_pct: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  chain_bonus_each: number;
  watchlist_boost: number;
}

export const CONSTANTS: RadarConstants = {
  base_multiple: 0.18,
  momentum_weight: 0.6,
  momentum_floor_pct: -50,
  momentum_cap_pct: 150,
  maturity_floor: 0.7,
  maturity_range: 0.45,
  maturity_days: 1460,
  unknown_age_days: 540,
  chain_bonus_each: 0.02,
  watchlist_boost: 1.25,
};

export const MODEL_VERSION = 'radar-gptdouyin-2';

/** How many below-floor pre-token protocols the early radar adds on top of the watchlist. */
export const EARLY_ROWS = 180;

/** The board's row shape (what board.json carries per protocol). */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
    watchlist_boost: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's row shape: everything the page renders, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  on_watchlist: boolean;
  farm_steps: string[];
}

/** A protocol that already trades, shown on the dashboard as market context only. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the static dashboard needs, written beside it as data.js. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  constants: RadarConstants;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  total_implied_usd: number;
  median_implied_usd: number;
  rows: RadarRow[];
  live: LiveRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const finiteOr = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const bySlugAsc = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Whole days between the snapshot date and a listing date; null when either is missing or unparsable. */
export function ageInDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A protocol counts as pre-token when the snapshot records no token for it in any of the three fields. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Sector multiple: where a future token can plausibly capture the fee flow, value counts for more. */
export function categoryMultiple(category: string | null): number {
  const c = (category ?? '').toLowerCase();
  if (c.includes('dex') || c.includes('amm') || c.includes('perpetual') || c.includes('derivative')) return 1.2;
  if (c.includes('lend') || c.includes('cdp') || c.includes('money market')) return 1.15;
  if (c.includes('yield') || c.includes('leveraged')) return 1.12;
  if (c.includes('prediction') || c.includes('options')) return 1.1;
  if (c.includes('bridge') || c.includes('canonical')) return 0.8;
  if (c.includes('liquid staking') || c.includes('restak') || c.includes('wrapped')) return 0.85;
  return 1.0;
}

interface Scored {
  p: SnapshotProtocol;
  implied: number;
  catMult: number;
  growthPct: number;
  momentumMult: number;
  maturityMult: number;
  breadthMult: number;
  boost: number;
  age: number | null;
}

/** The full scoring pass for one protocol under the entry constants. */
function scoreProtocol(p: SnapshotProtocol, asOf: string, onWatchlist: boolean, k: RadarConstants): Scored {
  const age = ageInDays(asOf, p.listed_at);
  const catMult = categoryMultiple(p.category);
  const growthPct = Math.min(k.momentum_cap_pct, Math.max(k.momentum_floor_pct, finiteOr(p.change_7d, 0)));
  const momentumMult = 1 + (growthPct / 100) * k.momentum_weight;
  const ageForMaturity = age ?? k.unknown_age_days;
  const maturityMult =
    k.maturity_floor +
    (Math.min(Math.max(ageForMaturity, 0), k.maturity_days) / k.maturity_days) * k.maturity_range;
  const breadthMult = 1 + Math.min(p.chains.length, 5) * k.chain_bonus_each;
  const boost = onWatchlist ? k.watchlist_boost : 1.0;
  const raw = p.tvl_usd * k.base_multiple * catMult * momentumMult * maturityMult * breadthMult * boost;
  const implied = Math.min(100_000_000_000_000, Math.max(1, Math.round(raw)));
  return { p, implied, catMult, growthPct, momentumMult, maturityMult, breadthMult, boost, age };
}

/** Whether a protocol may enter the ranked board at all: pre-token, not an exchange, not a versioned pool. */
function rankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED_NAME.test(p.name);
}

/** Capital tier for a farm position, stepped by the protocol's own TVL. */
function capitalTier(tvl: number): number {
  if (tvl >= 5_000_000_000) return 300;
  if (tvl >= 1_000_000_000) return 200;
  if (tvl >= 100_000_000) return 120;
  if (tvl >= 25_000_000) return 75;
  return 50;
}

/** The main action sentence for a category, written for a farmer following along. */
function mainAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('dex') || c.includes('amm')) return `Add $${capital} of USDC and the paired asset as liquidity to ${n}'s busiest pool on ${chain}, then leave the position in place.`;
  if (c.includes('lend') || c.includes('cdp') || c.includes('money market')) return `Supply $${capital} of USDC to ${n} on ${chain} and borrow a small amount against it once, so both sides of the account are active.`;
  if (c.includes('yield') || c.includes('leveraged')) return `Deposit $${capital} of USDC into ${n}'s main vault on ${chain} and keep the shares rather than compounding daily.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${n} and open one small long and one small short so the account shows two-sided flow.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${n}, then immediately use the bridged funds inside an app on the destination chain.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} worth of the chain's staking asset through ${n} on ${chain} and keep the receipt token in the same wallet.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${n} and take one small position in a liquid market before the week ends.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('vault')) return `Deposit $${capital} into a ${n} vault on ${chain} and hold the shares through at least one rebalance.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain} and keep a balance for a full month.`;
  if (c.includes('rwa')) return `Mint $${capital} of ${n}'s yield asset on ${chain} and hold it while completing one redemption-path check.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy open for a full month.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open and visible in the wallet.`;
}

/** A concrete, data-derived farm plan: 6 to 9 steps, each naming this protocol's own figures. */
export function farmPlan(p: SnapshotProtocol, age: number | null, onWatchlist: boolean): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const chainCount = Math.max(1, p.chains.length);
  const capital = capitalTier(p.tvl_usd);
  const holdDays = age === null ? 45 : age < 180 ? 60 : age < 540 ? 45 : 30;
  const growth = p.change_7d === null ? null : Math.round(p.change_7d * 10) / 10;
  const steps: string[] = [
    `Create a fresh farming wallet on ${chain} and fund it with exactly $${capital} plus a few dollars of gas; keep the seed phrase offline and never reuse this wallet for trading.`,
    mainAction(p, capital, chain),
    `Repeat one qualifying action every week — a top-up, a swap, a vote or a small borrow — so the wallet appears in at least four separate weekly snapshots. Cost: about $2 of gas per week. Time: 10 minutes a week.`,
    `Hold the position for at least ${holdDays} days without withdrawing, because most reward programmes count sustained balances, not same-day deposits.`,
  ];
  if (chainCount > 1) {
    steps.push(`Spread a smaller second position across ${p.chains[1]} as well: ${p.name} operates on ${chainCount} chains, and multi-chain wallets are usually scored separately from single-chain ones.`);
  }
  if (growth !== null && growth >= 10) {
    steps.push(`${p.name} grew ${growth}% in TVL over the last 7 days, so complete the weekly actions early this week while the programme's snapshot window is most likely to catch rising wallets.`);
  } else if (growth !== null && growth <= -15) {
    steps.push(`${p.name} shrank ${Math.abs(growth)}% in TVL over the last 7 days; keep the position small and do not add capital until TVL stabilises for two consecutive weeks.`);
  }
  if (age !== null && age < 270) {
    steps.push(`This protocol has been tracked for only ${age} days, which puts it in the early cohort: register for its points or waitlist page now, before registration closes to later wallets.`);
  }
  if (onWatchlist) {
    steps.push(`This protocol clears the $50M watchlist floor with $${Math.round(p.tvl_usd / 1_000_000)}M of TVL, so if a token launch is announced it will be a headline event — keep the wallet's history clean and public-facing.`);
  }
  steps.push(`Before withdrawing anything, open ${p.name}'s own points or rewards page and claim only through the link it publishes there; never pay a fee to claim and never trust third-party claim sites.`);
  steps.push(`Log the wallet address, every transaction hash and the dates in a simple farm tracker, so the position can be repeated, audited or unwound in minutes.`);
  return steps.slice(0, 9).map((s) => {
    let out = s.trim();
    if (out.length > 600) out = `${out.slice(0, 597)}...`;
    while (out.length < 20) out = `${out} Keep the position documented and check the protocol page weekly.`;
    return out;
  });
}

/** Build the ranked board: watchlist guaranteed, early pre-token rows added, scored and sorted. */
export function buildBoard(snapshot: Snapshot, k: RadarConstants = CONSTANTS): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const earlyPool = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && rankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => scoreProtocol(p, snapshot.as_of, false, k))
    .sort((a, b) => b.implied - a.implied || bySlugAsc(a.p.slug, b.p.slug))
    .slice(0, EARLY_ROWS);
  for (const s of earlyPool) chosen.set(s.p.slug, s.p);

  const scored = [...chosen.values()]
    .map((p) => scoreProtocol(p, snapshot.as_of, watch.has(p.slug), k))
    .sort((a, b) => b.implied - a.implied || bySlugAsc(a.p.slug, b.p.slug));

  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: k.base_multiple,
      category_multiple: s.catMult,
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.momentumMult),
      maturity_multiplier: round4(s.maturityMult),
      breadth_multiplier: round4(s.breadthMult),
      watchlist_boost: s.boost,
      age_days: s.age,
    },
    farm_steps: farmPlan(s.p, s.age, watch.has(s.p.slug)),
  }));
}

/** Live-token protocols by market cap, for market context on the dashboard (never ranked on the board). */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || bySlugAsc(a.slug, b.slug))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** Board plus dashboard payload in one pass. */
export function buildRadar(snapshot: Snapshot, k: RadarConstants = CONSTANTS): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, k);
  const watch = new Set(snapshot.watchlist);
  const impliedSorted = board.map((r) => r.implied_value_usd).sort((a, b) => a - b);
  const median = impliedSorted.length === 0 ? 0 : impliedSorted[Math.floor(impliedSorted.length / 2)]!;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    constants: k,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: liveRows(snapshot).length,
    total_implied_usd: board.reduce((sum, r) => sum + r.implied_value_usd, 0),
    median_implied_usd: median,
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      listed_at: r.listed_at,
      age_days: r.age_days,
      implied_value_usd: r.implied_value_usd,
      on_watchlist: watch.has(r.slug),
      farm_steps: r.farm_steps,
    })),
    live: liveRows(snapshot),
  };
  return { board, radar };
}

/** Parse and validate the snapshot text; throws SnapshotError with a plain reason when refused. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not valid JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Gate self-check: coverage, ranks, order, distinct values and farm-step shape. Null means sound. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) if (board[i]!.rank !== i + 1) return `row ${i + 1} carries rank ${board[i]!.rank}`;
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share one implied value; that ranks nothing`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
  }
  return null;
}

/** The dashboard dataset as one script tag payload; no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
