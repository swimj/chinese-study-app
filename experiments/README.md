# Diagnose slow lookup decisions from Singapore

Use the first run to measure connection setup and the second to compare
correct cards, mistakes and speed on fresh connections. Neither changes the
Journal. Only the private operator runs these commands.

From a clean checkout in `spikes/mandarin-journal` use Node 24.24+, Git and tar.
The private **mandarin-experiments** project runs one **one-shot** service in
`production`. Only shareable synthetic cases belong here. No Journal credentials,
database, domain, volume, listener or schedule.

## Once, by hand

1. Check Railway billing, capacity and region choice below. Create a
   [workspace token](https://docs.railway.com/integrations/api) for setup and teardown.
   Keep it private. It can reach every project in that workspace.
2. Fund both providers as needed. Create dedicated Decisions keys with small
   caps (for example $1 each). Set an [OpenRouter credit limit](https://openrouter.ai/docs/api_reference/limits)
   without resets and an enforced [OpenAI monthly key limit](https://developers.openai.com/api/docs/guides/spend-limits).
   If unavailable, use an enforced limit on a dedicated OpenAI project. Alerts
   alone won't stop calls. Allow for delayed charges and check shared balances.
3. Use a private operator account outside agent access. In the editor enter one
   assignment per line for `WORKSPACE_TOKEN`, `OPENROUTER_API_KEY` and
   `OPENAI_API_KEY`. Keep values out of arguments, chat and Git.

```sh
mkdir -p -m 700 ~/.config/mandarin-experiments
touch ~/.config/mandarin-experiments/owner.env
chmod 600 ~/.config/mandarin-experiments/owner.env
vi ~/.config/mandarin-experiments/owner.env
```

## Decide how to read the results before running

Use these as screening rules for a follow-up. **A fast wrong card is worse
than a fallback.** Keep the live [0.85 cutoff and 1,200 ms target](../decision-policy.ts).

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

## Run in order

From the Journal directory, install once per checkout. Skip setup if this
operator already has the experiment project's receipt.

```sh
npm ci
node experiments/main.ts setup
```

Setup checks capacity, previews the target and waits for `create`. It provisions
a fresh project, service, two provider variables, placement and environment token.
Keep the private ownership receipt `target.json` beside `owner.env`. Run and
fetch use only the receipt. The commands ignore Railway CLI links and never
adopt projects by name. Don't add other resources to this project.

```sh
node experiments/main.ts run lookup-timing
node experiments/main.ts run lookup-candidates
```

Each run uploads a [small build](Dockerfile) for [one Singapore replica](railway.json),
waits for exit and saves the panel under `.local/experiments/`. The two
commands above print their scores automatically. Every run prints the exact
[scoring command](../lookup-experiment/decision-metrics.ts) to replay that
directory offline. Only `run` spends provider credit. Calls are sequential
without retries. Builds and retrieval are outside the worker limit.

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

Both new runs use the [66 cases](../lookup-experiment/decision-cases.ts)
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

Read the new tables in milliseconds. Percentiles include failed attempts.
The on-time count includes only valid decisions, including deferrals, by
1,200 ms. Compare all right/wrong cards with those that could actually
appear by then. A six-second timeout is a lower bound. Setup runs through
DNS, TCP and TLS readiness. The remainder includes sending, waiting and
reading the answer. A failed handshake has no split. Medians need not add up.
Cost sums available charges and flags unpriced calls.

Ctrl-C stops local waiting. The worker retains its deadline. To retry retrieval
of the last acknowledged upload, use the same Git revision before starting
another run. This makes no model calls.

```sh
node experiments/main.ts fetch
```

Crashes, missing records, wrong placement or a missing completion marker leave
no published panel. If upload was unconfirmed, inspect Railway privately before
spending again. A dashboard restart repeats calls.

## Extend or remove

Keep [experiment.ts](experiment.ts), collection, scoring, limits and tests
in sync. Stay below the 500-line log retrieval limit. Verify offline with
Node, OpenSSL and Docker.

```sh
node --test experiments/*.test.ts
sh experiments/smoke.sh
```

```sh
node experiments/main.ts teardown
```

Teardown verifies ownership and inventory, then [stops the project and schedules
deletion](https://docs.railway.com/integrations/api/manage-projects) with a 48-hour
grace period. Repeating is safe. Local results remain. For partial setup, check
Railway and use teardown before retrying. Never retarget a receipt. When finished,
revoke the dedicated keys and workspace token and remove `owner.env`.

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
Setup counts Trial services workspace-wide. On a quota race it requests deletion
only of its own verified empty project. Free cannot pin the [Journal's Singapore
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

**Agents are off.** For future access prefer an operator-controlled wrapper
restricted to approved names and revisions. Even an isolated project token
allows arbitrary deployments that could extract provider keys or spend shared
credit. Never give an agent the owner file, workspace token or Journal access.
