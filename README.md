# Token Radar — best token launch radar (token-radar-01)

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/gptdouyin/makefun-token-radar-20261214/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/gptdouyin/makefun-token-radar-20261214/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the [token-radar-01 bounty on make.fun](https://make.fun/bounty/token-radar-01): a program that reads a sealed DefiLlama snapshot and ranks **pre-token protocols by implied launch value**, with a concrete farm plan for every row.

## What it does

`main.ts` (Node 22+, standard library only, no network) reads `snapshot.json`, scores every pre-token protocol, and writes `board.json`, the dashboard dataset (`data.js`), a static `dashboard/` page, and `dossier.json` (via the vendored `vendor/makefun-board.ts`).

- **Coverage:** every watchlist slug is always on the board, plus the 180 strongest pre-token protocols below the $50M floor — the early launches a radar exists to catch. Protocols that already trade a token are never ranked; they appear on the dashboard as market context only.
- **Implied value:** `TVL × 0.18 × category multiple × momentum (7-day TVL change) × maturity (tracked age) × chain breadth × watchlist boost (×1.25)`. Category multiples reward sectors where a future token can capture fee flow (DEX/perps 1.2, lending 1.15, yield 1.12) and discount pass-throughs (bridges 0.8). No protocol name is special-cased; ties break by slug, so output is byte-identical across runs.
- **Farm plans:** 6–9 steps per protocol, generated from its own record — category-specific first action, capital tier from TVL, hold period from age, multi-chain spread, growth-timed weekly actions, and an early-cohort registration step for young protocols.
- **Dashboard:** a single static page (no network) with live search, category filter, watchlist-only toggle, four sorts, and a detail panel showing the model's inputs and the full farm plan.

## Run it

```bash
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|input-directory>
# writes out/board.json, out/data.js, out/dashboard/, out/screenshots/, out/dossier.json
```

Serve `out/` statically (or open `out/dashboard/index.html` via a local server so `../data.js` resolves) to view the board.

## Layout

- `main.ts` — entry point: snapshot in, board + dashboard data + dossier out
- `lib/model.ts` — scoring model, farm-plan generator, snapshot validation, gate self-check
- `dashboard/` — static page (`index.html`, `app.css`, `app.js`)
- `screenshots/` — board, detail and filtered views of the dashboard
- `vendor/makefun-board.ts` — make.fun's dossier library, byte for byte as shipped

## License

MIT — see [LICENSE](LICENSE).

<sub>Entered on [make.fun](https://make.fun/?ref=z5zem0kr&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
