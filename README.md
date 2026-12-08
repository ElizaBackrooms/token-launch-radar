# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ElizaBackrooms/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ElizaBackrooms/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it ranks 187 pre-token protocols from the sealed DeFiLlama snapshot by implied launch value, with a static dashboard, detail view and farm plan for every row.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

---

Entry for make.fun bounty **token-radar-01** ("Build the best token launch
radar", $1,325 pool, 1st $1,000, ends Dec 14 2026 10:00 UTC):
https://make.fun/bounty/token-radar-01

It reads the sealed snapshot, ranks every protocol that still records **no
token** (no symbol, no CoinGecko id, no market cap) and is not a
wrapped/staked/bridged/CEX/versioned product of a traded token, and hands
in a static dashboard: ranked board, a detail view for every protocol,
search/category/chain/TVL filters, sorting, a separate tab for live-token
protocols, and a concrete farm plan per row.

On the kit snapshot (758 protocols, watchlist 40, floor $50M, as of
2026-11-14): **187 pre-token rows** ranked (all 40 watchlist protocols
covered, 147 early finds below/outside the watchlist), 155
wrapped/staked/etc. tokenless products set aside, 416 live-token protocols
separated (largest 80 shown in the dashboard).

## Run

Requires Node.js 22+ (TypeScript runs as-is). No dependencies, no keys, no
network: the program reads only the sealed snapshot.

```sh
# Grader shape: reads /input/snapshot.json, writes /output
node main.ts

# Local: point input/output anywhere
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/input/snapshot.json
# --input also accepts a directory; MAKEFUN_INPUT_DIR / --output work too.
```

Screenshots gate: the gate wants 3–4 images in `screenshots/`, so by
default `main.ts` exits 1 when fewer than 3 are present (after writing
board/data/dashboard, before the dossier). For a local data-only test,
pass `--allow-missing-screenshots` or set
`RADAR_ALLOW_MISSING_SCREENSHOTS=1`: it warns instead and skips
`dossier.json` when there are no screenshots at all. **Such an output is
not submittable.**

## Outputs (written to the output directory)

- `board.json` — `{rows:[{slug,name,rank,implied_value_usd,farm_steps}]}`,
  187 rows, ranks exactly 1..187, implied value non-increasing by rank,
  every watchlist slug covered, 7–8 farm steps per row.
- `data.js` — `window.RADAR = {...}`: board rows with model breakdown,
  signals and risks, plus the live-token set-aside list. The dashboard
  reads it as `../data.js`.
- `dashboard/` — copied from this repo: `index.html` + `app.css` + `app.js`
  (~27 KB total, no network URLs anywhere). Board + detail drawer per
  protocol + filters + sorting + live-token tab. Deep links:
  `?detail=<slug>`, `?category=Lending&minTvl=10000000`, `?q=`, `?chain=`,
  `?sort=`, `?watchlist=1`, `?view=live`.
- `screenshots/` — copied from this repo (see checklist: not yet shot).
- `dossier.json` — written last via `buildDossier` from
  `vendor/makefun-board.ts` (kit file, byte-for-byte) with
  `text_max_bytes: 65536`, so it byte-matches the scorer's rebuild.

## Method in one paragraph

Implied value = TVL × blended category multiple × launch-likelihood ×
maturity × 7d growth × chain breadth. The multiple blends a category prior
(rough traded-peer FDV/TVL: Prediction Market 1.2×, Derivatives 0.6×, Dexs
0.35×, Lending 0.18×, Risk Curators 0.05×, …) toward the snapshot's own
live-peer median mcap/TVL for that category, weighted by peer count and
clamped. Launch-likelihood is a category judgement (consumer DeFi with
airdrop history near 1; B2B curators/allocators and pure bridges
discounted hard). Maturity rewards 1–4 years tracked with no token
recorded; growth is the 7d TVL change clamped to ±30% and halved. Nothing
is keyed to protocol names. Farm plans are category-shaped with a size
tier, gas budget, weekly cadence over 8–12 weeks, and an exit rule. This
is a ranking device, not a valuation promise; no launch is guaranteed.

Top of the board on the kit snapshot: 1. Polymarket International $403M,
2. USDD $116M, 3. Hive Protocol $94M, 4. Bittensor dTAO $89M,
5. Extended Perps $75M.

## Submission checklist (make.fun)

- [x] `main.ts` at root reads the sealed `/input/snapshot.json`
      (`--input` / `MAKEFUN_INPUT_DIR` overrides), writes `/output/board.json`
      + `data.js`, copies `dashboard/` and `screenshots/`, writes
      `dossier.json` via `buildDossier` — verified against the kit snapshot
      in a temp output (board rules, coverage, monotonic implied value,
      farm-step lengths, dashboard file rules, dossier rebuild byte-match)
- [x] `vendor/makefun-board.ts` copied byte-for-byte from the official kit
      (the only byte-copy; model and dashboard are original)
- [x] Dashboard source ~27 KB (< 64 KB dossier text cap), no http(s) in
      attributes/CSS/imports, MIT `LICENSE` included
- [ ] 3 screenshots under `screenshots/` (board, detail, filtered;
      3–4 images, each ≤512 KiB, long side ≤1440, short side ≥800, aim
      300–350 KB each) — `screenshots/` is currently **empty**;
      `./screenshots.sh` is ready and needs a browser-equipped session.
      Until then a default run exits 1 by design.
- [ ] Public GitHub repo created after Nov 14 2026 10:00 UTC —
      **needs frito's GitHub** (no push done)
- [ ] make.fun account + Solana payout wallet linked, entry signed with
      that wallet (`.makefun/owner.json` if repo owner ≠ account GitHub
      login) — **needs frito's wallet decision; no entry fee**
- [ ] Transcript bundle via kit CLI (`node cli/makefun.mjs bundle`)
      covering every session that built the entry, then `check`, then
      submit (max 5/day, 10 total; last submission before Dec 14 10:00 UTC
      counts)

## What's left before Dec 14

1. Screenshots (browser session), then a default run to confirm exit 0
   and the dossier with the real screenshots.
2. Public repo push + wallet/account + signed submission.
3. Optional polish: per-protocol points-program research for top-20 farm
   plans, visual pass from the real screenshots.

---

<sub>Entered on [make.fun](https://make.fun/?ref=pewe5wke&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
