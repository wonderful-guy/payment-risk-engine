# payment-risk-engine

[![CI](https://github.com/wonderful-guy/payment-risk-engine/actions/workflows/ci.yml/badge.svg)](https://github.com/wonderful-guy/payment-risk-engine/actions/workflows/ci.yml)

A fraud and risk scoring service for card payments. Every decision comes with the rules that fired and a sentence a reviewer can read, and an optional LLM can weigh in on borderline cases without ever seeing raw PII.

![Screenshot](docs/screenshot.png)

Most early fraud setups are either a vendor black box ("score 87, reason unavailable") or a pile of `if` statements nobody can tune. This sits in between: rules are typed objects or a JSON file, each one returns points and a reason, and a replay simulator tells you what precision and recall a threshold change would give you before you make it.

## What it does

- Scores a payment in well under a millisecond and returns `approve`, `review` or `block`, the score, every reason and the latency.
- Ships seven rule types: velocity over sliding windows (card, email, IP, device), amount z-score against the customer's own history, card testing (small declines then a large charge), BIN country vs IP country, new account with a high amount, disposable email domains and impossible travel.
- Rules are plain TypeScript objects or entries in a JSON rules file, checked on load with errors that name the broken rule.
- Optional second opinion from any OpenAI compatible model on review cases only. Emails, Luhn-valid card numbers, phone numbers and IPs are replaced with stable tokens before the call and put back in the answer for the analyst. The model can move a case to approve or block only with a stated reason. Off by default for real models; the demo uses a deterministic mock.
- Replays about 5000 seeded synthetic payments with six injected fraud patterns and reports precision and recall per rule, per pattern and overall, plus the full curve for thresholds 1 to 100.
- Dashboard: live feed, review queue with approve and block, rule hit rates with on/off switches, threshold editor, simulator with a threshold slider and a hand drawn SVG chart, and a form to score your own payload.
- Stores everything in one SQLite file through the built-in `node:sqlite`. No runtime dependencies at all.

![Replay simulator: precision and recall by review threshold, drawn as SVG, with per rule metrics](docs/simulator.png)

![Review queue: reasons per case and the second opinion, with approve and block](docs/queue.png)

## Quick start

```sh
git clone https://github.com/wonderful-guy/payment-risk-engine.git
cd payment-risk-engine
npm install
npm start
```

Open http://localhost:3001. On first start the database is seeded with 5000 synthetic payments and a new one arrives every 2.5 seconds, so the feed, queue and hit rates have data straight away.

Score a payment from the command line:

```sh
curl -s localhost:3001/score -H 'content-type: application/json' -d '{
  "amount": 189900, "currency": "USD", "ip": "203.0.113.77",
  "ip_geo": { "country": "US", "lat": 34.05, "lon": -118.24, "city": "Los Angeles" },
  "customer": { "id": "cus_42", "email": "deal.hunter@mailinator.com", "created_at": "2026-12-03T09:00:00Z" },
  "card": { "bin": "431940", "last4": "0007", "country": "GB" }
}'
```

```json
{
  "id": "pay_6c1f...",
  "decision": "block",
  "score": 65,
  "reasons": [
    { "rule_id": "new_account_high_amount", "score": 25, "reason": "Account created 3 hours ago is paying $1,899.00" },
    { "rule_id": "bin_ip_country_mismatch", "score": 20, "reason": "Card issued in GB, IP located in US" },
    { "rule_id": "disposable_email", "score": 20, "reason": "Email uses the disposable domain mailinator.com" }
  ],
  "rule_decision": "review",
  "decided_by": "llm",
  "second_opinion": {
    "provider": "mock",
    "suggested": "block",
    "reason": "Brand new account (deal.hunter@mailinator.com) on a throwaway email with no payment history, paying $1,899.00.",
    "masked_reason": "Brand new account ([EMAIL_b1ee06]) on a throwaway email with no payment history, paying $1,899.00.",
    "applied": true,
    "note": "Moved from review to block: the reviewer gave a reason"
  },
  "case_id": 120,
  "latency_ms": 0.52,
  "rules_latency_ms": 0.13
}
```

The rules put it in review (65 is between 40 and 75); the second opinion moved it to block and said why. `masked_reason` is exactly what the model wrote: it only ever saw the token.

## Run it on macOS

Prerequisites: Node 22.13 or newer. With [nvm](https://github.com/nvm-sh/nvm): `nvm install 22 && nvm use` (the repo has an `.nvmrc`). Nothing else: no database server, no Docker.

```sh
npm install
npm start
```

You should see:

```
Seeded 5000 synthetic payments in 1.0s (data/risk.db)
payment-risk-engine listening on http://localhost:3001
  Dashboard:  http://localhost:3001/
  Score API:  POST http://localhost:3001/score
  Reviewer:   mock (deterministic, no API key needed)
  Demo traffic: on, every 2500 ms
```

Run the simulator from the terminal:

```sh
npm run simulate                    # seed 42, 5000 payments
npm run simulate -- --seed 7 --size 20000 --rules my-rules.json
```

## Run it on Windows

Prerequisites: Node 22.13 or newer: `winget install OpenJS.NodeJS.LTS`, or [nvm-windows](https://github.com/coreybutler/nvm-windows) then `nvm install 22` and `nvm use 22`.

In PowerShell:

```powershell
npm install
npm start
```

To change a setting for one run:

```powershell
$env:PORT = "4000"; $env:DEMO_TRAFFIC = "false"; npm start
```

Scoring from PowerShell:

```powershell
$body = @{ amount = 4599; currency = "USD"; ip = "198.51.100.24"
  customer = @{ id = "cus_1"; email = "maya@example.com"; created_at = "2025-01-10T00:00:00Z" }
  card = @{ bin = "424242"; last4 = "4242" } } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:3001/score -ContentType "application/json" -Body $body
```

## Run it on Linux

Prerequisites: Node 22.13 or newer: `nvm install 22`, or NodeSource (`curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs`). Distribution packages of Node are often older than 22.13 and lack `node:sqlite`; check with `node -v`.

```sh
npm install
npm start
```

Same output as on macOS. The database file is `data/risk.db`; delete it to start over with fresh seed data.

## Configuration

All optional. Set them in the shell or in a `.env` file (see `.env.example`).

| Variable | Default | What it does |
| --- | --- | --- |
| `PORT` | `3001` | HTTP port |
| `HOST` | `localhost` | Bind address. `localhost` listens on both 127.0.0.1 and ::1. Use `0.0.0.0` in a container. |
| `DATABASE_PATH` | `data/risk.db` | SQLite file, created on first start. `:memory:` for a throwaway run. |
| `RULES_FILE` | built-in | Path to a JSON rules file. The default is `src/engine/default-rules.json`. |
| `SEED_DATA` | `true` | Seed 5000 synthetic payments into an empty database. |
| `DEMO_TRAFFIC` | `true` | Generate a synthetic payment on a timer so the dashboard moves. Turn off in production. |
| `TRAFFIC_INTERVAL_MS` | `2500` | Interval for demo traffic. |
| `LLM_REVIEWER` | `mock` | `mock`, `openai` (any OpenAI compatible API) or `off`. |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Chat completions base URL: OpenAI, Azure OpenAI, OpenRouter, Ollama (`http://localhost:11434/v1`), vLLM. |
| `LLM_API_KEY` | none | Sent as a bearer token. |
| `LLM_MODEL` | none | Required when `LLM_REVIEWER=openai`. |
| `LLM_APPLY` | `true` | `false` records the model's verdict as a suggestion and never changes a decision. A good first week setting. |
| `LLM_TIMEOUT_MS` | `10000` | After this the case stays in review. |
| `PII_TOKEN_SECRET` | random | HMAC secret for tokens. Set it to keep tokens stable across restarts. |

## How it works

```
POST /score
   |
   v
validate --> normalize (keys per card/email/IP/device/customer, BIN country)
   |
   v
rules engine  <-- sliding windows + per customer running stats (SQLite)
   |  sum of points, capped at 100
   v
score < review ........................... approve
review <= score < block .. review case --> second opinion?  mask PII -> model -> unmask
   |                                          approve / block with a reason, or stays in queue
score >= block ........................... block
   |
   v
decision log, rule hits, review queue (SQLite) --> dashboard
```

Main files:

- `src/engine/rules.ts`: the seven rule factories and their typed configs. A rule is `{ id, name, description, evaluate(ctx) => hit | null }`.
- `src/engine/engine.ts`: runs rules, isolates a rule that throws, sums and decides.
- `src/engine/history.ts` and `src/server/sqlite-history.ts`: sliding windows in memory (binary search on sorted arrays, for the simulator) and in SQLite (an index on key and time per dimension). Both pass the same test suite.
- `src/pii/mask.ts`: tokenization, unmasking and a last check that refuses to send anything that still looks like PII.
- `src/review/`: the case sent to the model, the policy that decides what a verdict may change, the mock and the OpenAI compatible client.
- `src/sim/`: seeded generator (customers, cards, cities, six fraud campaigns), replay and metrics.
- `src/server/`: HTTP API on `node:http`, persistence and config. `src/web/`: React dashboard built with Vite.

Writing a rule in TypeScript, side by side with JSON configs:

```ts
import { buildRules, RiskEngine, defaultRulesFile, type Rule } from './src/engine/index.js';

const highRiskMerchant: Rule = {
  id: 'gift_cards',
  name: 'Gift card merchant',
  description: 'Gift cards are the usual cash out for stolen cards.',
  evaluate: ({ event }) =>
    event.raw.merchant === 'Gift Card Hub'
      ? { ruleId: 'gift_cards', score: 15, reason: 'Merchant sells gift cards', evidence: {} }
      : null,
};

const file = defaultRulesFile();
const engine = new RiskEngine(buildRules([...file.rules, highRiskMerchant]), file.thresholds);
```

## API

| Method | Path | What it does |
| --- | --- | --- |
| `POST` | `/score` | Score a payment. 201 with the decision; 200 with the stored result if the `id` was scored before. |
| `POST` | `/events/:id/outcome` | Report the processor result (`approved` or `declined`). Feeds the card testing rule. |
| `GET` | `/events?limit=&after=` | Recent decisions, newest first. |
| `GET` | `/events/:id` | One decision with reasons and second opinion. |
| `GET` | `/cases?status=open\|resolved` | Review queue. |
| `POST` | `/cases/:id/resolve` | `{ "decision": "approve" \| "block", "note"?: "..." }`. 409 if already resolved. |
| `GET` | `/rules` | Rules with parameters and 24 hour hit counts and rates. |
| `PATCH` | `/rules/:id` | `{ "enabled": false }`. Kept across restarts. |
| `GET`, `PUT` | `/settings` | Read or set `{ "thresholds": { "review": 40, "block": 75 } }`. |
| `GET` | `/stats` | Last 24 hours: counts by decision and decider, open cases, rules latency p50/p95/p99. |
| `POST` | `/simulate` | `{ "seed": 42, "size": 5000 }`. Full report with curve and raw points. |
| `GET` | `/health` | Liveness, reviewer and thresholds. |

`POST /score` body. Amounts are integers in minor units. The engine never needs a full card number:

| Field | Required | Notes |
| --- | --- | --- |
| `id` | no | Your payment id. Generated if missing. Retries with the same id are not double counted. |
| `timestamp` | no | ISO 8601. Windows use this, not the server clock, so backfills work. |
| `amount`, `currency` | yes | `4599`, `"USD"` |
| `customer` | yes | `{ id, email, created_at, phone? }` |
| `card` | yes | `{ bin, last4, fingerprint?, country? }`. Country is looked up from the BIN if missing. |
| `ip` | yes | |
| `ip_geo` | no | `{ country, lat, lon, city? }` from your GeoIP provider. Geo rules skip without it. |
| `device_id`, `merchant`, `description` | no | `description` is free text and is masked before any model call. |

Errors are JSON: `{ "error": { "code": "invalid_request", "message": "...", "details": { "errors": [...] } } }`, with every validation problem listed at once.

## Tests

```sh
npm test          # 70 tests, about half a second
npm run typecheck
```

They cover every rule (firing and not firing), sliding windows on both history implementations with the same suite, the rules file validator, Luhn, masking and unmasking (stable tokens, look-alikes left alone, field and free text masking), the verdict policy, timeouts and failures in the second opinion, the OpenAI client against a fake `fetch`, generator determinism, the simulator's published numbers on seed 42, and the HTTP API on an ephemeral port with an in-memory database. CI runs them on Ubuntu (Node 22 and 24), macOS and Windows.

## Deploying

- **VPS with systemd:** `npm ci && npm run build`, then run `node --disable-warning=ExperimentalWarning dist/server/main.js` as a service with `HOST=0.0.0.0`, `DEMO_TRAFFIC=false`, `SEED_DATA=false` and `DATABASE_PATH` on a persistent disk. Put it behind a reverse proxy that adds auth.
- **Docker:** a `node:22-slim` image with the same commands; mount a volume for `DATABASE_PATH`.
- **Render, Fly.io, Railway:** works as a single instance with a persistent volume. SQLite means one writer, so do not scale it horizontally.

## Design notes

- **Points, not a model.** At seed stage you have tens of fraud cases, not tens of thousands. Additive rules with readable reasons can be tuned by an ops person and explained to a card network; a trained model can come later and be added as one more rule.
- **The LLM is a reviewer, not a decider.** It only sees review cases, can only move them to approve or block, and must give a reason. Malformed replies, timeouts and HTTP errors leave the case in the queue. `LLM_APPLY=false` lets you measure it before trusting it.
- **Masking is deterministic.** Tokens are an HMAC of the normalized value, so the model can still see "the same email as in the description" without seeing the email. A final check refuses to send a case that still matches any PII pattern.
- **Windows use event time.** Replays, backfills and late events give the same answers as live traffic. The simulator and the server share the rules code, so the numbers in the simulator are the numbers you get.
- **Synchronous SQLite.** `node:sqlite` is synchronous, so each score and its writes are atomic with no locking code, and a window query is one index range scan.

## Limitations

- Demo rule parameters are tuned on synthetic data. Replay your own labelled history (`npm run dataset` shows the format) before trusting the thresholds.
- `node:sqlite` is still marked experimental in Node 22 and 24; the start script hides the warning.
- One process, one SQLite file. Fine for thousands of payments a minute, not for a multi-region setup.
- There is no authentication. Run it on a private network or behind a proxy that adds it.
- The decision log is never pruned (window history is pruned after 30 days). With demo traffic on, it grows by about 35,000 rows a day.
- The BIN table and disposable domain list are small samples. Plug in a real BIN database and a maintained list for production.
- The mock reviewer is a fixed set of judgments for the demo, not a model.

## Author

Built by Roman Baranov. [LinkedIn](https://www.linkedin.com/in/deserwantus) · [Portfolio](https://wonderful-guy.github.io) · [GitHub](https://github.com/wonderful-guy)

## License

MIT © Roman Baranov
