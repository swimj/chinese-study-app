# Run the Singapore lookup experiments

Use your own account and a clean checkout with Node 24.24+, Git and tar.
From the repository root, install dependencies and open the settings file.

```sh
npm ci
mkdir -p -m 700 ~/.config/mandarin-experiments
vi ~/.config/mandarin-experiments/owner.env
```

Enter one `NAME=value` per line. Keep the values out of Git, chat and shell commands.

- `WORKSPACE_TOKEN` — In [Railway account settings → Tokens](https://docs.railway.com/integrations/api),
  select one workspace with room for a private project and Singapore placement.
- `OPENROUTER_API_KEY` — Create a dedicated Decisions key with a small
  [credit limit](https://openrouter.ai/docs/api_reference/limits) and no resets.
- `OPENAI_API_KEY` — Create a dedicated Decisions key with an enforced
  [monthly cap](https://developers.openai.com/api/docs/guides/spend-limits) on the key or a dedicated project.

Fund both providers and start with $1 caps. Alerts alone won't stop calls.

```sh
node experiments/main.ts setup                 # type create to confirm
node experiments/main.ts run lookup-timing     # measure connection setup
node experiments/main.ts run lookup-candidates # compare speed and accuracy
```

Wait for **Experiment service ready** before running. Setup checks Railway's
saved settings for one Singapore replica with restarts disabled. Each `run`
checks again before uploading. The worker checks its actual region before
calling either provider.

Run one command at a time. Each run prints scores and saves results under
`.local/experiments/`. If interrupted, use `node experiments/main.ts fetch`
at the same commit **before** starting another run. Only `run` spends provider credit.

When finished, run `node experiments/main.ts teardown`, revoke the dedicated
credentials and remove `owner.env`. Local results stay on disk.

## Recovery and reuse

- Keep `target.json` beside `owner.env`. Setup saves the project and service
  IDs as it goes. If setup stops, fix the reported problem and rerun
  `node experiments/main.ts setup`. Confirm to finish the verified project.
  An existing service keeps its original provider keys. If token creation
  was interrupted, check Railway for an unused **Experiment runner** token
  in that project and revoke it before retrying.
- If Railway reports another region or cannot confirm placement, fetch any
  outstanding results before changing an existing deployment. Starting a
  replica can repeat paid calls. In the Railway dashboard, open
  **mandarin-experiments → production → one-shot → Settings → Scale → Regions**
  and keep just one replica in **Southeast Asia Metal**
  (Singapore, `asia-southeast1-eqsg3a`). Check **Restart Policy → Never**
  and apply any changes. Rerun the command that stopped. A resumed `setup`
  reads back the correction without rewriting it. A `run` that stopped
  before upload never changes placement or replaces the last run.
- Without a receipt, inspect Railway for a project created by your attempt.
  If a reply was lost, remove an unfinished project or service manually only
  after confirming its identity and creation time. Setup never adopts by name.
  Leave the private **mandarin-experiments** project dedicated to **one-shot**.
  Use only shareable synthetic cases. Keep credentials and Railway access away from agents.
- After setup, skip straight to `run`. Run and fetch need only the receipt.
  Ctrl-C stops local waiting. The worker keeps its deadline. Fetch reads the
  last acknowledged upload without new calls. If upload was unconfirmed,
  check Railway before spending again. If the worker stopped early, look
  for **Incomplete experiment** in the deployment logs.
  Crashes, missing records, wrong placement or a missing completion marker
  leave no published panel.
- Teardown checks ownership and inventory, then [stops deployments and schedules
  deletion](https://docs.railway.com/integrations/api/manage-projects#delete-a-project).
  Railway documents a 48-hour grace period. Whether the workspace still lists
  the project during that window needs a live check. If it does, setup refuses
  to reuse the name. Retry after deletion.

## Runs and limits

Each run uploads a [small build](Dockerfile) for one Singapore replica
and prints an [offline scoring command](../lookup-experiment/decision-metrics.ts).
Calls are sequential without retries. Builds and retrieval are outside the worker limit.

| Run | Maximum calls | Per call | Worker limit | Likely model cost |
| --- | ---: | ---: | ---: | ---: |
| `lookup-timing` | 132 | 6 s | 21 min | $0.002 OpenRouter |
| `lookup-candidates` | 462 | 6 s | 48 min | $0.004 OpenRouter + $0.002 OpenAI |
| Optional original `node experiments/main.ts run lookup` | 264 | 1.2 s | 6 min | $0.002 OpenRouter + $0.004 OpenAI |

Estimates use about 300 input tokens per call and December 26, 2026
[OpenRouter rates](https://openrouter.ai/api/v1/models?output_modalities=decisions)
($0.02–0.042 per million) and [Luna Decisions pricing](https://developers.openai.com/api/docs/guides/decisions#pricing-and-availability)
($0.10 per million). Allow for tokenization, price changes and billable
timeouts. Check balances for actual charges.

Timing and candidates use the [66 cases](../lookup-experiment/decision-cases.ts)
and only the live sense question, with sentence context and inline focus.

- **Timing** sends 66 pairs to the live d1-ultra route. The worker waits
  six seconds between pairs and 50 ms inside each pair. Each pair starts
  with a new single-socket HTTPS agent with no TLS session cache. Its second request
  asks about the case half a panel away so it cannot immediately repeat
  the first prompt. Each case occurs once in each position. A second
  request that opens another socket is reported separately. This controls
  the socket explicitly. It does not measure how often the Journal's default
  fetch pool reuses connections, simulate minutes of idleness or clear DNS caches.
- **Candidates** interleaves all seven options on new connections. Compare
  the live OpenRouter alpha path with [v1](https://openrouter.ai/docs/guides/features/decisions#migrating-from-the-alpha-routes)
  for d1-ultra, v1 for Perplexity Decider v1.2, Jev 1.14, d1.2 and
  [Clef Flash](https://openrouter.ai/cloudflare/clef-flash) (Cloudflare only),
  and direct OpenAI Luna Decisions.
- **Original lookup** still asks both unit and sense questions for
  d1-ultra and Luna with the live deadline and default fetch behavior.

Read the tables in milliseconds. Percentiles include failed attempts.
The on-time count includes only valid decisions, including deferrals, by
1,200 ms. Compare all right/wrong cards with those that could actually
appear by then. A six-second timeout is a lower bound. Setup runs through
DNS, TCP and TLS readiness. The remainder includes sending, waiting and
reading the answer. A failed handshake has no split. Medians need not add up.
Cost sums available charges and flags unpriced calls.

## Reading the results

Use these as screening rules for a follow-up. **A fast wrong card is worse
than a fallback.** Keep the live [0.85 cutoff and 1,200 ms target](../src/reading/decision-policy.ts).

1. **Check for failures first.** A quick HTTP error earns no speed credit.
   Investigate authorization, rate limits, invalid responses or a dead route
   before attributing misses to distance. If fresh d1-ultra already gives
   ≥90% valid answers on time, the slowdown may be intermittent. Check the
   hosted path before changing it.
2. **Test keeping connections open** if fresh d1-ultra misses that target,
   confirmed reuse reaches it and improves the on-time share by at least
   15 percentage points, and setup accounts for most of the median gap.
   Require at least 50 confirmed reuses. Frequent reconnects make this
   comparison inconclusive. Check whether a connection can survive real idle
   gaps before relying on it.
3. **Consider another route or model** if it delivers ≥90% on time on new
   connections and beats fresh live-route d1-ultra by ≥15 points. Prefer
   the same model if it qualifies. Require at most as many wrong cards and
   at most three fewer right cards than d1-ultra on the full 66, including
   late answers. Also require no extra wrong cards and more right cards
   **within** 1,200 ms. If the live route fails too often to judge accuracy,
   use the [earlier 37 right, 1 wrong](../lookup-experiment/README.md) as
   a provisional reference and confirm against a working baseline.
4. **Test another execution region** if successful replies still commonly
   arrive late on reused sockets, most time is spent after setup and no
   accurate alternative clears the target. Include the extra hop back to
   Singapore in that test. These runs alone cannot isolate geography from
   routing, queuing or model time.

Treat near ties and borderline cutoffs as inconclusive. Repeat a promising
comparison at another time before acting. These are small samples on fixed,
provisionally labelled cases. They can reveal large gaps and recurring errors,
but cannot establish typical traffic, stable tail latency or equal accuracy.

## Extend and test

Setup uses the [CLI's scaling patch](https://github.com/railwayapp/cli/blob/3124fb465b30efec42e96aaf9e0b66a0aba9bb93/src/commands/scale.rs#L210-L236)
and checks the service's [region map](https://github.com/railwayapp/cli/blob/3124fb465b30efec42e96aaf9e0b66a0aba9bb93/src/commands/mcp/tools/service.rs#L50-L90)
in the committed environment configuration. Keep the uploaded [railway.json](railway.json)
consistent with those settings. [Railway limits file overrides to legacy services](https://docs.railway.com/config-as-code)
until January 1, 2027. They apply to a deployment and leave the saved settings unchanged.

Keep [experiment.ts](experiment.ts), collection, scoring, limits and tests
in sync. Stay below the 500-line log retrieval limit. Verify offline with
Node, OpenSSL and Docker.

```sh
node --test experiments/*.test.ts
sh experiments/smoke.sh
```

## Findings checked 2026-12-26

[Pricing](https://railway.com/pricing) · [Free and Trial](https://docs.railway.com/pricing/free-plan) ·
[Regions](https://docs.railway.com/deployments/regions) · [Log retention](https://docs.railway.com/observability/logs)

| Plan | Projects | Services per project | Placement | Logs |
| --- | ---: | ---: | --- | --- |
| Free | 1 | 3 | Railway chooses for this service | 3 days |
| Trial | 5 reported¹ | 5 | Selectable, limited Trial restricts egress | 7 days |
| Hobby | 50 | 50 | Selectable | 7 days |
| Pro | 100 | 100 | Concurrent regions | 30 days |
| Enterprise | Unlimited | Unlimited | Concurrent regions | Up to 90 days |

¹ Confirm the [reported Trial project count](https://station.railway.com/questions/projects-limits-797a0c14)
in the workspace. A [Trial rejected service six across projects](../hosted/RAILWAY.md).
Setup counts Trial services workspace-wide. If a quota changes during setup, free capacity
and resume the saved project. Free cannot pin the [Journal's Singapore
region](../.railway/railway.ts), `asia-southeast1-eqsg3a`.

**Cost.** Expect about $0 incremental idle usage. The process exits with
[restarts disabled](https://docs.railway.com/deployments/restart-policy), no persistent
storage and [free builds and image storage](https://docs.railway.com/pricing/plans).
[Active usage and plan minimums](https://docs.railway.com/pricing) still apply
(Hobby $5, Pro $20 monthly). [Additional workspaces](https://docs.railway.com/projects/workspaces)
require Pro or Enterprise. [Railway alerts and hard stops](https://docs.railway.com/pricing/cost-control)
cover workspace Compute and separately Railway Agent. No documented per-project
dollar cap. Never use a shared Compute stop for experiments. It can stop the
Journal too. Replica CPU/RAM ceilings limit resources only.

**Automation.** The [API](https://docs.railway.com/integrations/api/manage-services)
and [CLI schema](https://github.com/railwayapp/cli/blob/3124fb465b30efec42e96aaf9e0b66a0aba9bb93/src/gql/schema.json)
support the setup and deletion operations. [Project tokens](https://docs.railway.com/cli/deploying#using-project-tokens)
can deploy and read logs in one environment. They cannot provision or remove
projects or reach the Journal project. [railway run](https://docs.railway.com/cli/run)
executes locally. We use the [CLI upload protocol](https://github.com/railwayapp/cli/blob/3124fb465b30efec42e96aaf9e0b66a0aba9bb93/src/controllers/upload.rs#L165-L237)
for remote execution. Disk is [ephemeral](https://docs.railway.com/deployments/reference).
After [Completed](https://github.com/railwayapp/cli/blob/3124fb465b30efec42e96aaf9e0b66a0aba9bb93/src/commands/output/service_summary.rs#L641-L643),
the script fetches [deployment logs](https://docs.railway.com/integrations/api/manage-deployments)
by upload ID and reconstructs questions at the matching revision. Rows record
that revision and the [observed region](https://docs.railway.com/variables/reference).

**Live checks.** Only the operator's run can verify capacity, exact token
permissions, placement, log delivery after exit, provider access, latency and
charges. Offline tests use stand-ins.
