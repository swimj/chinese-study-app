# Run a lookup experiment in Singapore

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

## Set up and run

```sh
npm ci
node experiments/main.ts setup
node experiments/main.ts run lookup
```

Setup checks capacity, previews the target and waits for `create`. It provisions
a fresh project, service, two provider variables, placement and environment token.
Keep the private ownership receipt `target.json` beside `owner.env`. Run and
fetch use only the receipt. The commands ignore Railway CLI links and never
adopt projects by name. Don't add other resources to this project.

Each run uploads a [small build](Dockerfile) for [one Singapore replica](railway.json).
Both `d1-ultra` and `luna-decisions` get both questions for all
[66 cases](../lookup-experiment/decision-cases.ts) with the [live policy](../decision-policy.ts)
(sentence, inline, 1,200 ms, 0.85). **264 sequential calls maximum, no retries,
six minutes of worker time.** The [provider](../lookup-experiment/decision-provider.ts)
times each call separately from startup. Timeouts can still cost money.

Run waits for exit, saves two `.local/experiments/lookup-…/*.jsonl` files and
prints the exact [scoring command](../lookup-experiment/decision-metrics.ts).
Read sense p50/p90 in ms alongside errors. Failed calls stay in the denominator.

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

Add a name to [experiment.ts](experiment.ts) and its manifest enum. For example,
reuse the lookup entry with just the Luna arm. Keep the bounds. A different
protocol also needs compatible collection, scoring and tests. Verify offline
with Docker before committing the reviewed code.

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
