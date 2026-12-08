// Token Launch Radar — make.fun bounty token-radar-01.
//
// Reads ONLY the sealed snapshot (default /input/snapshot.json; override with
// --input <file|dir> or MAKEFUN_INPUT_DIR), ranks the protocols that record
// no token by a risk-adjusted implied launch value, and writes to the output
// directory (default /output; override with --output <dir> or
// MAKEFUN_OUTPUT_DIR):
//   board.json    {rows:[{slug,name,rank,implied_value_usd,farm_steps}]}
//   data.js       window.RADAR = {...} for the dashboard (board + live set-aside)
//   dashboard/    copied from this repo (index.html + app.css + app.js)
//   screenshots/  copied from this repo (3-4 images; see below)
//   dossier.json  buildDossier() from vendor/makefun-board.ts, written last
//
// Screenshots: the gate wants 3-4 images in screenshots/, so by default this
// program exits 1 when fewer than 3 are present (after writing board/data/
// dashboard, before the dossier). For a local data-only test, pass
// --allow-missing-screenshots or set RADAR_ALLOW_MISSING_SCREENSHOTS=1: it
// then warns instead, and skips dossier.json when there are no screenshots
// at all (buildDossier refuses an empty screenshots/). Such an output is
// NOT submittable. No network, no dependencies: Node 22+ standard library.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// ---------------------------------------------------------------- snapshot

interface Protocol {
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

interface Snapshot {
  as_of: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

function fail(message: string, code = 1): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail("snapshot is not valid JSON", 2);
  }
  const s = raw as Record<string, unknown>;
  if (!Array.isArray(s.protocols) || !Array.isArray(s.watchlist)) {
    fail("snapshot needs protocols[] and watchlist[]", 2);
  }
  const seen = new Set<string>();
  const protocols: Protocol[] = [];
  for (const item of s.protocols as Record<string, unknown>[]) {
    const p: Protocol = {
      slug: String(item.slug ?? ""),
      name: String(item.name ?? ""),
      category: typeof item.category === "string" ? item.category : null,
      chains: Array.isArray(item.chains) ? item.chains.filter((c): c is string => typeof c === "string") : [],
      tvl_usd: typeof item.tvl_usd === "number" && Number.isFinite(item.tvl_usd) ? item.tvl_usd : 0,
      change_7d: typeof item.change_7d === "number" && Number.isFinite(item.change_7d) ? item.change_7d : null,
      mcap_usd: typeof item.mcap_usd === "number" && Number.isFinite(item.mcap_usd) ? item.mcap_usd : null,
      listed_at: typeof item.listed_at === "string" ? item.listed_at : null,
      gecko_id: typeof item.gecko_id === "string" && item.gecko_id !== "" ? item.gecko_id : null,
      symbol: typeof item.symbol === "string" && item.symbol !== "" && item.symbol !== "-" ? item.symbol : null,
    };
    if (!p.slug || !p.name || seen.has(p.slug)) continue;
    seen.add(p.slug);
    protocols.push(p);
  }
  const watchlist = (s.watchlist as unknown[]).filter(
    (w): w is string => typeof w === "string" && seen.has(w),
  );
  return {
    as_of: typeof s.as_of === "string" ? s.as_of : "unknown",
    floor_usd: typeof s.floor_usd === "number" ? s.floor_usd : 0,
    protocols,
    watchlist,
  };
}

// ------------------------------------------------------------------- model
//
// implied_value_usd = TVL x blended category multiple x launch-likelihood
//                     x maturity (age with no token) x 7d growth x chain breadth
//
// The blended multiple starts from a hand-set category prior (rough median
// FDV/TVL of traded peers) and is pulled toward the snapshot's OWN live-peer
// median mcap/TVL for that category, weighted by how many live peers carry
// a market cap: multiple = exp((1-w) ln prior + w ln peerMedian),
// w = min(0.65, n/(n+6)), peer median clamped to [0.02, 2.5]. Categories
// with no live peers keep the prior. Nothing is keyed to protocol names.
//
// Launch-likelihood is a category judgement, not a prediction: consumer
// DeFi with a points/airdrop history (Dexs, Lending, Derivatives,
// Prediction Market) scores near 1; B2B curators/allocators and pure
// bridges, which rarely issue a community token, are discounted hard.
// Maturity rewards 1-4 years tracked with no token recorded ("overdue"),
// discounts brand-new listings (pre-token by design, or never) and very
// old ones (if it were coming, it likely would have). Growth is the 7d TVL
// change, clamped to +/-30% and halved into a 0.85-1.15 factor, so one
// noisy week cannot dominate size. Breadth adds 1% per extra chain, cap 9%.

const PRIOR_MULTIPLE: Record<string, number> = {
  "Dexs": 0.35, "Lending": 0.18, "Uncollateralized Lending": 0.18,
  "Yield": 0.25, "Yield Aggregator": 0.25, "Derivatives": 0.6,
  "Interest Rate Derivatives": 0.4, "Options": 0.4, "Options Vault": 0.3,
  "Cross Chain Bridge": 0.15, "Bridge": 0.15, "CDP": 0.15, "CDP Manager": 0.2,
  "RWA": 0.2, "Prediction Market": 1.2, "Privacy": 0.5, "Payments": 0.4,
  "Insurance": 0.3, "NFT Marketplace": 0.8, "Gaming": 1.0, "Social": 1.0,
  "Oracle": 0.8, "Services": 0.5, "Indexes": 0.3, "Farm": 0.1,
  "Leveraged Farming": 0.15, "Algo-Stables": 0.1, "Basis Trading": 0.3,
  "Chain": 0.7, "Rollup": 0.7, "Risk Curators": 0.05,
  "Onchain Capital Allocator": 0.1, "Collateral Markets": 0.35,
  "Collateral Management": 0.2, "Liquidity Manager": 0.15,
  "Launchpad": 0.5, "Token Locker": 0.3, "Governance Incentives": 0.3,
  "Crypto Card Issuer": 0.4, "OTC Marketplace": 0.3, "Restaking": 0.12,
  "Staking Pool": 0.08, "CeDeFi": 0.2, "Stablecoin Wrapper": 0.1,
  "Stablecoin Issuer": 0.2, "Synthetics": 0.4, "AI Agents": 0.8,
};
const DEFAULT_MULTIPLE = 0.22;

const LAUNCH_LIKELIHOOD: Record<string, number> = {
  "Dexs": 0.95, "Lending": 0.95, "Uncollateralized Lending": 0.9,
  "Derivatives": 0.95, "Prediction Market": 1.0, "Yield": 0.85,
  "Yield Aggregator": 0.8, "Options": 0.85, "Interest Rate Derivatives": 0.8,
  "Launchpad": 0.9, "Collateral Markets": 0.8, "Restaking": 0.75,
  "Governance Incentives": 0.8, "Basis Trading": 0.7, "CDP": 0.7,
  "CDP Manager": 0.65, "RWA": 0.65, "Liquidity Manager": 0.7,
  "Leveraged Farming": 0.7, "Farm": 0.65, "Indexes": 0.6,
  "Insurance": 0.6, "Chain": 0.55, "Payments": 0.55, "Staking Pool": 0.5,
  "Stablecoin Wrapper": 0.5, "Stablecoin Issuer": 0.55,
  "Onchain Capital Allocator": 0.32, "Risk Curators": 0.2,
  "Collateral Management": 0.35, "Bridge": 0.35, "Cross Chain Bridge": 0.35,
  "CeDeFi": 0.4, "Crypto Card Issuer": 0.6, "OTC Marketplace": 0.5,
};
const DEFAULT_LIKELIHOOD = 0.6;

// A protocol records a live token when the snapshot carries a symbol or a
// CoinGecko id (mcap alone never appears without one of those here, but it
// counts too). Those are set aside, never ranked as pre-token.
function recordsToken(p: Protocol): boolean {
  return p.symbol !== null || p.gecko_id !== null || (p.mcap_usd !== null && p.mcap_usd > 0);
}

// Wrapped/staked/bridged products of a token that already trades are not
// launches waiting to happen. Excluded by category, by whole-word name
// markers, by exchange prefix, and by version suffix (a V2 of a tokened
// protocol). Watchlist slugs are always kept: the house list is the floor.
const EXCLUDE_CATEGORIES = new Set([
  "Liquid Staking", "Liquid Restaking", "Restaked BTC", "Canonical Bridge",
  "Bridge", "CEX", "Anchor BTC", "Decentralized BTC", "Stablecoin Wrapper",
  "CeDeFi", "Dual-Token Stablecoin", "Staking Pool", "Restaking",
]);
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;
const VERSION_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCHANGE_NAME = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

function isCandidate(p: Protocol, watchlist: Set<string>): boolean {
  if (recordsToken(p)) return false;
  if (watchlist.has(p.slug)) return true;
  if (p.category !== null && EXCLUDE_CATEGORIES.has(p.category)) return false;
  if (WRAPPED_NAME.test(p.name) || VERSION_NAME.test(p.name) || EXCHANGE_NAME.test(p.name)) return false;
  return true;
}

function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / 86_400_000));
}

function maturityFactor(age: number | null): number {
  if (age === null) return 0.92;
  if (age < 90) return 0.75;
  if (age < 365) return 0.9;
  if (age < 730) return 1.0;
  if (age < 1460) return 1.08;
  return 0.95;
}

function growthFactor(change7d: number | null): number {
  if (change7d === null) return 1;
  const clamped = Math.max(-30, Math.min(30, change7d));
  return 1 + clamped / 200;
}

interface PeerStat { n: number; median: number | null; prior: number; multiple: number }

function peerStats(protocols: Protocol[]): Map<string, PeerStat> {
  const ratios = new Map<string, number[]>();
  for (const p of protocols) {
    if (!recordsToken(p) || p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const cat = p.category ?? "Other";
    const list = ratios.get(cat) ?? [];
    list.push(p.mcap_usd / p.tvl_usd);
    ratios.set(cat, list);
  }
  const stats = new Map<string, PeerStat>();
  const categories = new Set(protocols.map((p) => p.category ?? "Other"));
  for (const cat of categories) {
    const prior = PRIOR_MULTIPLE[cat] ?? DEFAULT_MULTIPLE;
    const list = (ratios.get(cat) ?? []).slice().sort((a, b) => a - b);
    let median: number | null = null;
    if (list.length > 0) {
      const mid = Math.floor(list.length / 2);
      median = list.length % 2 === 1 ? list[mid]! : (list[mid - 1]! + list[mid]!) / 2;
    }
    let multiple = prior;
    if (median !== null) {
      const clamped = Math.max(0.02, Math.min(2.5, median));
      const w = Math.min(0.65, list.length / (list.length + 6));
      multiple = Math.exp((1 - w) * Math.log(prior) + w * Math.log(clamped));
    }
    stats.set(cat, { n: list.length, median, prior, multiple });
  }
  return stats;
}

// --------------------------------------------------------------- farm plan
//
// Concrete, category-shaped steps with a size, a cost and a cadence. The
// suggested size scales with TVL tier (bigger protocol, bigger crowd, more
// size needed to be seen) and is always framed as money that can sit for
// 8-12 weeks. One wallet, real use, records kept: the anti-sybil shape
// every serious points program now filters for.

const CHEAP_CHAINS = ["Base", "Arbitrum", "Optimism", "Polygon", "Solana", "BSC", "Binance", "Avalanche", "Linea", "Scroll", "Sonic", "Berachain", "Plasma", "Monad", "Hyperliquid L1", "Ink", "Katana", "Unichain"];

function farmChain(p: Protocol): string {
  for (const c of CHEAP_CHAINS) if (p.chains.includes(c)) return c;
  return p.chains[0] ?? "its main chain";
}

function sizeTier(tvl: number): { size: string; gas: string } {
  if (tvl >= 5e8) return { size: "$2,000-$5,000", gas: "$30-$80" };
  if (tvl >= 1e8) return { size: "$1,000-$2,500", gas: "$20-$50" };
  if (tvl >= 2.5e7) return { size: "$500-$1,000", gas: "$10-$30" };
  return { size: "$250-$500", gas: "$5-$20" };
}

const CATEGORY_ACTION: Record<string, string> = {
  "Dexs": "Provide liquidity in a major pair (not a memecoin pool) and route 2-3 real swaps a week through it; LP depth plus repeat volume are the two criteria DEX snapshots weight most.",
  "Lending": "Supply a blue-chip asset, then borrow a small amount against it and repay on schedule; using both sides of the book counts, and keep the health factor comfortably above liquidation.",
  "Uncollateralized Lending": "Build the credit profile first (identity/social links if asked), then take and repay one small loan on time; repayment history is the asset a launch would reward.",
  "Derivatives": "Trade small size 2-3 times a week and leave margin parked between sessions; volume plus open-interest history matter more than PnL, and avoid leverage you cannot afford to lose.",
  "Interest Rate Derivatives": "Open one fixed-rate position and hold it to maturity rather than flipping; duration held is exactly what rate markets can measure and reward.",
  "Options": "Buy or sell one small option per expiry cycle and let some expire in the money; repeat participation across expiries beats one large trade.",
  "Yield": "Deposit into a flagship vault and let it compound untouched for the full window; early, long-duration depositors are weighted highest in every vault snapshot so far.",
  "Yield Aggregator": "Deposit into a flagship vault and let it compound untouched for the full window; early, long-duration depositors are weighted highest in every vault snapshot so far.",
  "Prediction Market": "Trade several different markets and leave a resting limit order in one; resolved-market participation is hard to fake and is usually weighted over raw volume.",
  "RWA": "Complete KYC early if the app offers it, then hold one position through a full yield cycle; RWA snapshots gate on verified holders, and KYC queues close fast near announcements.",
  "CDP": "Mint a modest amount of the stablecoin against blue-chip collateral and keep the position open; outstanding debt held over time is the measurable footprint.",
  "CDP Manager": "Automate one real position (leverage or protection) and leave the automation running; managed TVL over time is what this category can count.",
  "Basis Trading": "Hold the basis position through at least one full funding cycle instead of entering and exiting in a day; time-in-position is the sybil-resistant signal here.",
  "Risk Curators": "Deposit into a vault this curator manages on a lending market and stay through a rebalance; note the curator itself may never tokenize, so treat yield as the return and any token as a bonus.",
  "Onchain Capital Allocator": "Deposit into a flagship vault and stay for the full window; allocators reward sticky capital, but many never issue a token, so only farm size whose yield you would take anyway.",
  "Collateral Markets": "Restake/collateralize a blue-chip asset and delegate to an operator, then leave it delegated; delegated balance-days are the metric collateral networks snapshot.",
  "Restaking": "Restake a blue-chip asset and delegate to an operator, then leave it delegated; delegated balance-days are the metric restaking networks snapshot.",
  "Staking Pool": "Stake and leave the position delegated through several reward epochs; epoch count held is the measurable loyalty signal.",
  "Liquidity Manager": "Deposit into a managed LP vault and stay through at least two rebalances; managed-liquidity duration is what this category can count.",
  "Leveraged Farming": "Open one modest leveraged farm position with a wide liquidation buffer and hold it; position-days, not entry size, are the durable signal.",
  "Farm": "Stake in a core farm (not an incentivized memecoin pool) and compound rewards weekly; core-pool duration is what survives sybil filters.",
  "Chain": "Bridge a meaningful amount in, use two or three native apps weekly, and bridge a small amount back out; chain airdrops reward native activity, not just bridged balance.",
  "Cross Chain Bridge": "Bridge a meaningful amount in both directions at least twice, weeks apart; unique-bridge-user snapshots are common and repeat use separates real users.",
  "Bridge": "Bridge a meaningful amount in both directions at least twice, weeks apart; unique-bridge-user snapshots are common and repeat use separates real users.",
  "Payments": "Make several small real payments over separate weeks and keep a balance parked; payment count and balance-days are the measurable footprint.",
  "Insurance": "Buy one small cover policy or stake in the underwriting pool and hold to expiry; underwriting duration is the signal this category can measure.",
  "Indexes": "Buy and hold the index token/product through a rebalance; holding through rebalances proves duration better than a same-day round trip.",
  "Governance Incentives": "Claim/compound incentives weekly and vote or delegate if governance exists; participation streaks are the measurable signal.",
  "CeDeFi": "Keep a balance parked and make a few real trades or transfers across separate weeks; account age plus balance-days are what a centralized snapshot can see.",
  "Stablecoin Wrapper": "Wrap/hold a balance through a full yield cycle and use it in one partner protocol; held balance-days across integrations are the signal.",
  "Crypto Card Issuer": "Order/activate the card if offered and make small weekly purchases; spend history is impossible to fake cheaply and is the obvious snapshot metric.",
  "OTC Marketplace": "Complete one small real trade and keep the account funded between trades; completed-trade history is the measurable footprint.",
};
const DEFAULT_ACTION = "Use the core product weekly with real size, not a single test transaction; repeat usage over separate weeks is what every snapshot so far has weighted.";

function farmSteps(p: Protocol, age: number | null): string[] {
  const cat = p.category ?? "DeFi";
  const chain = farmChain(p);
  const { size, gas } = sizeTier(p.tvl_usd);
  const steps: string[] = [
    `Week 0, about 15 minutes: verify ${p.name} from its DefiLlama listing (slug ${p.slug}) rather than a search ad, bookmark the official app, and use one fresh wallet you will keep for this farm only.`,
    `Put ${size} to work on ${chain} (its cheapest listed chain) only if you can leave it there 8-12 weeks; budget ${gas} total for gas/fees across the whole farm, and never farm with borrowed or rent money.`,
    CATEGORY_ACTION[cat] ?? DEFAULT_ACTION,
    `Repeat the core ${cat} action once a week for 8-12 weeks (10 minutes a session) and vary amounts slightly; a weekly streak reads as a real user, a one-day burst reads as a sybil.`,
  ];
  if (p.chains.length > 1) {
    steps.push(`If fees stay cheap, repeat one small action on a second listed chain (${p.chains.find((c) => c !== chain) ?? chain}); multi-chain users are a distinct, often separately rewarded cohort.`);
  }
  if (age !== null && age >= 730) {
    steps.push(`It has been tracked ${Math.floor(age / 365)}+ years with no token recorded, so check official channels weekly for a foundation, points season, or governance post; those usually precede a launch by 1-3 months and windows close quickly.`);
  } else {
    steps.push(`Check official channels weekly for a points season, quest program, or foundation announcement; those usually precede a token by 1-3 months, and early-season multipliers are where the edge is.`);
  }
  steps.push(`Keep a simple log (date, tx hash, amount, action) and screenshot any points balance monthly; if a snapshot misses you, that log is your appeal, and it takes 2 minutes a week.`);
  steps.push(`Exit rule: if TVL falls more than 40% from the snapshot level, a contract is exploited, or no points/launch signal appears in 6 months, withdraw and redeploy; no token is guaranteed and the yield alone must justify staying.`);
  return steps;
}

// ------------------------------------------------------------------- board

interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  multiple: number;
  prior_multiple: number;
  peer_median: number | null;
  peer_n: number;
  likelihood: number;
  maturity: number;
  growth: number;
  breadth: number;
  score: number;
  signals: string[];
  risks: string[];
}

function signalsAndRisks(p: Protocol, age: number | null, likelihood: number): { signals: string[]; risks: string[] } {
  const signals: string[] = [];
  const risks: string[] = [];
  if (p.tvl_usd >= 1e9) signals.push("Over $1B TVL with no token recorded: a launch would be a major event.");
  else if (p.tvl_usd >= 1e8) signals.push("Over $100M TVL and still records no token.");
  else if (p.tvl_usd >= 5e7) signals.push("Above the $50M watchlist floor.");
  else signals.push("Below the watchlist floor: early, smaller crowd, cheaper to stand out.");
  if (p.change_7d !== null && p.change_7d > 10) signals.push(`TVL up ${p.change_7d.toFixed(1)}% in 7 days: momentum into a possible launch window.`);
  else if (p.change_7d !== null && p.change_7d > 2) signals.push(`TVL up ${p.change_7d.toFixed(1)}% in 7 days.`);
  if (p.change_7d !== null && p.change_7d < -15) risks.push(`TVL down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days: shrinking before any launch.`);
  else if (p.change_7d !== null && p.change_7d < -5) risks.push(`TVL down ${Math.abs(p.change_7d).toFixed(1)}% in 7 days.`);
  if (p.chains.length >= 8) signals.push(`Live on ${p.chains.length} chains: a broad distribution surface for a launch.`);
  else if (p.chains.length >= 4) signals.push(`Live on ${p.chains.length} chains.`);
  if (age !== null && age >= 730) signals.push(`Tracked ${Math.floor(age / 365)}+ years with no token recorded: overdue by sector norms.`);
  else if (age !== null && age < 90) risks.push("Listed under 90 days ago in the snapshot: may be pre-token by design, or may never launch.");
  if (age === null) risks.push("No listing date in the snapshot: maturity is assumed, not measured.");
  if (likelihood >= 0.9) signals.push(`${p.category ?? "This category"} is a proven airdrop category: points and seasons usually precede a token.`);
  if (likelihood <= 0.35) risks.push(`${p.category ?? "This category"} rarely issues a community token; ranked down despite its size, and any farm must pay on yield alone.`);
  risks.push("No token is guaranteed; many protocols never launch, or launch with a tiny community allocation.");
  return { signals, risks };
}

function scoreOf(p: Protocol, age: number | null, likelihood: number): number {
  const size = Math.max(0, Math.min(40, (Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) * 16));
  const momentum = p.change_7d === null ? 5 : Math.max(0, Math.min(15, 7.5 + p.change_7d * 0.5));
  const maturity = age === null ? 6 : age < 90 ? 3 : age < 365 ? 7 : age < 1460 ? 12 : 8;
  const breadth = Math.min(8, p.chains.length);
  return Math.round(Math.max(0, Math.min(100, size + likelihood * 25 + momentum + maturity + breadth)) * 10) / 10;
}

function buildRows(snapshot: Snapshot): Row[] {
  const watchlist = new Set(snapshot.watchlist);
  const peers = peerStats(snapshot.protocols);
  const rows: Row[] = [];
  for (const p of snapshot.protocols) {
    if (!isCandidate(p, watchlist)) continue;
    const cat = p.category ?? "Other";
    const peer = peers.get(cat) ?? { n: 0, median: null, prior: DEFAULT_MULTIPLE, multiple: DEFAULT_MULTIPLE };
    const likelihood = LAUNCH_LIKELIHOOD[cat] ?? DEFAULT_LIKELIHOOD;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const maturity = maturityFactor(age);
    const growth = growthFactor(p.change_7d);
    const breadth = 1 + Math.min(9, Math.max(0, p.chains.length - 1)) * 0.01;
    const implied = Math.max(1, Math.round(p.tvl_usd * peer.multiple * likelihood * maturity * growth * breadth));
    const { signals, risks } = signalsAndRisks(p, age, likelihood);
    rows.push({
      slug: p.slug, name: p.name, rank: 0, implied_value_usd: implied,
      farm_steps: farmSteps(p, age),
      category: cat, chains: p.chains, tvl_usd: p.tvl_usd,
      change_7d: p.change_7d, listed_at: p.listed_at, age_days: age,
      watchlist: watchlist.has(p.slug),
      multiple: peer.multiple, prior_multiple: peer.prior,
      peer_median: peer.median, peer_n: peer.n,
      likelihood, maturity, growth, breadth,
      score: scoreOf(p, age, likelihood), signals, risks,
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}

function boardIssue(rows: Row[], snapshot: Snapshot): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows, gate wants 100-4000`;
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const r of rows) {
    if (!slugs.has(r.slug)) return `slug ${r.slug} is not in the snapshot`;
    if (seen.has(r.slug)) return `slug ${r.slug} appears twice`;
    seen.add(r.slug);
    if (!r.name) return `row ${r.slug} has no name`;
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `row ${r.slug} implied value is not a positive integer`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${r.slug} farm step is ${len} characters`;
    }
  }
  for (const w of snapshot.watchlist) if (!seen.has(w)) return `watchlist slug ${w} is not covered`;
  const byRank = rows.slice().sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `ranks are not exactly 1..${rows.length}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) {
      return `implied value rises at rank ${i + 1}`;
    }
  }
  return null;
}

// -------------------------------------------------------------------- main

function argValue(name: string): string | null {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? null : eq.slice(name.length + 3);
}

const inputArg = argValue("input") ?? process.env.MAKEFUN_INPUT_DIR ?? "/input";
const inputFile = inputArg.endsWith(".json") ? inputArg : join(inputArg, "snapshot.json");
if (!existsSync(inputFile)) {
  fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory>, set MAKEFUN_INPUT_DIR, or mount the sealed /input`, 2);
}
const out = argValue("output") ?? process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const allowMissingShots =
  process.argv.includes("--allow-missing-screenshots") ||
  process.env.RADAR_ALLOW_MISSING_SCREENSHOTS === "1";

const snapshot = parseSnapshot(readFileSync(inputFile, "utf8"));
const rows = buildRows(snapshot);
const issue = boardIssue(rows, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);

const liveAll = snapshot.protocols.filter(recordsToken).sort((a, b) => b.tvl_usd - a.tvl_usd);
const tokenlessAll = snapshot.protocols.filter((p) => !recordsToken(p));
const live = liveAll.slice(0, 80).map((p) => ({
  slug: p.slug, name: p.name, category: p.category ?? "Other", chains: p.chains,
  tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd,
  symbol: p.symbol, listed_at: p.listed_at,
}));

const radar = {
  as_of: snapshot.as_of,
  floor_usd: snapshot.floor_usd,
  counts: {
    protocols: snapshot.protocols.length,
    watchlist: snapshot.watchlist.length,
    board: rows.length,
    live_total: liveAll.length,
    live_shown: live.length,
    tokenless_total: tokenlessAll.length,
    set_aside_wrapped: tokenlessAll.length - rows.length,
  },
  rows,
  live,
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, "board.json"), `${JSON.stringify({
  rows: rows.map((r) => ({
    slug: r.slug, name: r.name, rank: r.rank,
    implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
  })),
})}\n`);
const dataJson = JSON.stringify(radar).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
writeFileSync(join(out, "data.js"), `window.RADAR = ${dataJson};\n`);

function copyTree(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith(".")) continue;
    const path = join(from, name);
    if (statSync(path).isDirectory()) {
      for (const inner of copyTree(path, join(to, name))) copied.push(`${name}/${inner}`);
    } else if (statSync(path).isFile()) {
      copyFileSync(path, join(to, name));
      copied.push(name);
    }
  }
  return copied;
}

const dashboardFiles = copyTree(join(HERE, "dashboard"), join(out, "dashboard"));
const shots = copyTree(join(HERE, "screenshots"), join(out, "screenshots"))
  .filter((name) => !name.includes("/"));
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
}
if (shots.length < 3) {
  const msg = `screenshots/ holds ${shots.length} image${shots.length === 1 ? "" : "s"}: hand in 3-4, the board, a detail view and a filtered view`;
  if (!allowMissingShots) fail(`${msg} (or pass --allow-missing-screenshots for a local data-only test)`);
  process.stderr.write(`token radar: warning: ${msg}; continuing only because missing screenshots were allowed, this output is not submittable\n`);
}

let dossierNote = "skipped (no screenshots)";
if (shots.length > 0) {
  writeFileSync(join(out, "dossier.json"), buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }));
  dossierNote = join(out, "dossier.json");
}

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols as of ${snapshot.as_of}, ${snapshot.watchlist.length} on the watchlist, ${rows.length} pre-token rows ranked, ${liveAll.length} live-token protocols set aside (${live.length} shown)\n` +
  `token radar: top: ${rows.slice(0, 5).map((r) => `${r.rank}. ${r.name} $${Math.round(r.implied_value_usd / 1e6)}M`).join(" | ")}\n` +
  `token radar: wrote ${join(out, "board.json")}, ${join(out, "data.js")}, ${join(out, "dashboard")} (${dashboardFiles.length} files), ${join(out, "screenshots")} (${shots.length} images), dossier: ${dossierNote}\n`,
);
