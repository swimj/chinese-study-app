# What will grow the Journal’s Railway bill?

**Historical estimate for the hosted prototype.** The figures and monitoring
ideas below assume its separate workflows, heartbeat, backups and copy jobs.
For the deployed design, budget for every resident journal, image bytes,
and PostgreSQL queue writes. See [capacity](hosted-service.md#capacity)
and [recovery compatibility](../hosted/RECOVERY.md). The previous monitoring
commands are retired.

Ranked by likely impact during personal use and the pilot. USD per 30 days,
from the idle Singapore trial to ten heavy learners after a year. These are
**scenario estimates**. No Railway account or private journal was measured.

1. **Memory · $4.50–14.50.** Web, worker and PostgreSQL stay resident even
   with no visitors. Concurrency, caches and extra replicas raise the average.
2. **Daily copy upload · $0–8.23.** Off today. Every extra GB in the
   [encrypted dump](../hosted/recovery/copy.sh) adds **$1.50/month** once
   enabled, even if nobody returns. This can overtake CPU.
3. **CPU · $0.10–2.40.** Queue checks run even when empty. Jobs, requests,
   compression and restore drills add work.
4. **PITR uploads · $0–1.50.** Off today. Every write can generate WAL.
   Weekly fulls and daily differentials also send compressed bytes.
5. **PostgreSQL volume · $0.03–1.45.** Originals, rows, indexes and local
   WAL occupy disk. Capacity can force a plan change long before disk is expensive.
6. **Other public traffic · <$0.01 to $0.51.** Replies, screenshot views,
   requests to providers and repeated pending-page responses scale with use.
7. **PITR bucket · $0–0.45.** Four full backups, differentials and their
   WAL accumulate for roughly four weeks, then roll over as the database grows.

**Start with idle spend.** The [sign-in trial](../hosted/RAILWAY.md)
has two synthetic accounts. PITR and the daily copy are off. Assume no reply jobs.
In [Workspace Settings → Usage](https://docs.railway.com/projects/project-usage)
record the project cost change over a quiet 24 hours, then multiply by 30.
Compare to **$4.63–10.84 idle**. In each service’s
[Metrics](https://docs.railway.com/observability/metrics) record mean RAM
and CPU over the same window. Repeat over a week and again after enabling
recovery. That difference tests the biggest guesses below. Exclude deploys
and restore drills. Short container runs cannot predict sustained cost.

## What deserves a look?

Use these investigation thresholds weekly and after a change. Keep the
[recovery checks](../hosted/RECOVERY.md) unchanged.
Unknown means no evidence. The trial lacks recovery evidence by design.

| Question | Reading and trigger |
| --- | --- |
| Is fixed spend rising? | Usage → project run rate above $11 idle or up 25% at comparable load. Check credit and days remaining before each trial session. At $0.17/day a fresh $5 lasts under 30 days. |
| Which process is responsible? | Service Metrics → Memory and CPU. Investigate a sustained extra 0.10 GB or 0.05 vCPU across services ($1/month each), especially worker plus postgres while quiet. |
| Are copies getting expensive or unsafe? | The former status command reported copy bytes. Each 100 MB increase in `offsiteBytes` adds $0.15/month. At 4 GB review staging space, duration and [single PUT capacity](../hosted/OFFSITE.md) before further growth. |
| Is the database growing faster than expected? | Postgres Metrics → Volume Usage versus Railway capacity and status `freeMiB`. Investigate at 80% used, under 1 GiB free, or growth over 80 MB/active learner/month. A 500 MB trial volume cannot clear the free-space check. |
| Is backup churn high despite stable data? | Postgres Metrics → public outbound GB/month and Railway Usage → bucket GB-month. After a full cycle, investigate either above twice K below at current size. Check full backup days separately from steady WAL traffic. |
| Are pages or provider requests expensive? | Service Metrics → web + worker public outbound above 1 GB/active learner/month. Check repeated image downloads and pending replies first. |

Only on a disk surprise, compare these byte readings a week apart in the
operator’s private `psql` session on `journal`. If only the volume jumps,
check local WAL and filesystem overhead. If tables grow, the second query
includes indexes and oversized values.

```sql
SELECT pg_database_size(current_database());
SELECT schemaname, relname, pg_total_relation_size(relid) AS bytes
FROM pg_stat_user_tables ORDER BY bytes DESC LIMIT 5;
```

Skip standing table scans, user counters and a new status field. The meters
show spend, the query explains growth, and raw WAL bytes and poll counts
alone predict neither compressed traffic nor billed CPU. Backup age tracks recoverability.

## Store one answer, preserve its uses

For the [hosted practice port](hosted-service.md#what-travels-with-a-learner),
commit the ordered attempt, event, evidence links and session change together.
Use learner-scoped foreign keys, a unique submission receipt for retries
and distinct presentation and teaching receipts. [Local attempts](../practice-storage.ts)
and [answerEvent](../journal.ts) already share an ID.

* **Narrow event and attempt rows.** Keep sequence, UTC instant (legacy
  unknown stays unknown), learner zone, session, card version, kind,
  target/sense links, purpose, stage, taught, recognition, correctness,
  reveal, landed, check outcome, grade source, verdict, flags and preferences.
  Link append-only judgments and corrections. [Priority](../priority.ts)
  distinguishes recall from recognition and excludes flagged work and read
  checks. [Contrast](../contrast.ts) also needs the exact response and options.
* **Scheduling edges and live state.** Keep comparison, retry root, first
  miss, policy, callback, follow-up and source answer IDs, skips, timing,
  pending grading and feedback, and remaining obligations. Preserve the
  comparison event on the graded opening that settles its scheduled review.
  Keep the original card and objective for linked answers and scheduled work.
* **Immutable content by reference.** Store exact typed text once, freeze
  each distinct cue, hint, translation, choices, accepted answers, reference,
  explanation, source and curation revision once, and link exact feedback and
  hooks. History, Tutor quotes, retry grading, refresh, [curation](../curation-pool.ts)
  and [teaching](../teaching-events.ts) can read these long after grading.
  Older feedback may exist only on the attempt. Keep translation-open evidence
  separate from learning events. Check outcomes and topic preferences
  belong to the attempt shown to the learner, distinct from the grade.
* **Optional diagnostic rows.** Duplicate renderings, raw grading traces,
  [shadow comparisons](../recall-shadow-activity.ts) and debug metadata could
  later be shortened, sampled or removed if unreferenced. Preserve provenance
  and allow reports to show missing detail. First prove identical priority,
  scheduling, History links and feedback with diagnostics absent.
  No retention period or pruning is proposed.

## Cheap follow-ups, only if the readings warrant them

* The prototype worker waited 250 ms between passes (up to
  10.4 million/month) and updated one row
  about every 15 seconds (173,000 writes/month). Try backing off empty polls
  to 1 s while preserving heartbeat and testing pickup latency. Up to 75%
  fewer checks save $0.30/month if polling alone uses 0.02 vCPU. Assume
  no RAM or heartbeat WAL saving.
* Back off long pending pages from 1 s to 5 s or return only changes.
  At 20 KB/response per 100 pending hours, 80% fewer responses save about
  $0.29. Check reply latency first.
* Avoid duplicating card bodies during the port. Every 100 MB of text
  avoided saves about $0.11/month including recovery.

## Numbers to replace

**Rates checked 2026-12-23.** [Railway container plans](https://docs.railway.com/pricing/plans)
charge $10/GB-month RAM, $20/vCPU-month, $0.15/GB-month of
[used volume](https://docs.railway.com/volumes/reference) and $0.05/GB
public egress. Builds and image storage are free. Keep database traffic
[private](https://docs.railway.com/pricing/understanding-your-bill).
[PITR](https://docs.railway.com/volumes/point-in-time-recovery) charges
compressed uploads plus [bucket storage](https://docs.railway.com/storage-buckets/billing)
at $0.015/GB-month. Bucket reads and API operations are free.
Exclude external storage, model fees and tax.

For this project alone pay the greater of usage and the plan minimum,
Hobby $5 or Pro $20. [Private image pulls](https://docs.railway.com/builds/private-registries)
or over 5 GB of volume require Pro here. The [Trial](https://docs.railway.com/pricing/free-plan)
grant ends at $5 or 30 days. The figures below are usage before credits.

| Recovery on | Volume GB | PITR GB | One copy GB | Monthly usage | Above recovered idle |
| --- | ---: | ---: | ---: | ---: | ---: |
| Empty idle | 0.20 | 0.25–1.15 | 0.01 | $4.80–11.62 | — |
| Owner, first month | 0.33–0.37 | 0.65–1.79 | 0.09–0.11 | $5.09–12.43 | $0.29–0.80 |
| Owner, year end | 0.43–1.27 | 0.85–4.38 | 0.13–0.63 | $5.18–13.51 | $0.37–1.88 |
| Ten, first month | 0.37–0.72 | 0.86–4.15 | 0.10–0.31 | $6.26–18.25 | $1.45–6.62 |
| Ten, year end | 1.36–9.69 | 2.88–30.03 | 0.51–5.49 | $7.14–29.04 | $2.34–17.41 |

**Capacity warning.** Ten heavy learners add 0.78 GB/month on disk and
0.45 GB/month per dump. Plan for Pro around month six and revisit uploads
by month nine. The high endpoint prices successful copies beyond today’s
[5 GB S3 single PUT](https://docs.aws.amazon.com/AmazonS3/latest/userguide/upload-objects.html)
limit. Today that copy would fail.

### Measure privately

Follow the [stopped-copy and seal procedure](../RUNBOOK.md#seal-and-check-a-stopped-copy-for-hosted-import)
including all siblings. From `spikes/mandarin-journal` with the same `SET` run

```sh
node journal-size.ts "$SET/copy" "$SET/manifest.json"
```

`fileBytes` includes SQLite, WAL, SHM and sidecars. Separately, `total.bytes`
sums UTF-8 column values (numbers as text, null zero) and sidecars. Counts
are rows, embedded messages carved out of the journal body, or files.
`recentCount` and `recentBytes` cover the last 30 days by recorded time,
including attempts joined by event ID, curation children by pass, adjacent
replies by user turn and screenshots by first dated reference. These are
current bytes attributed to dates. For net growth including `undatedBytes`,
compare two reports 30 days apart.

One synthetic [fixture](../fixture.ts) **measured** six answer events
(3,553 bytes), six attempts (5,248), 113 curation rows (152,045), seven
lookup files (4,944). Small scripted cards averaged 1.47 KB combined.
Use the **guesses** below until replaced. Each pair gives low then high.
Use decimal GB for rough arithmetic.

| Per active learner per 30 days | Low MB | High MB | Replace with category recent bytes |
| --- | ---: | ---: | --- |
| Practice (20 × 3 KB to 100 × 4 KB daily, earlier estimate) | 1.8 | 12 | `answerEvents` + `attempts` (also includes refresh and reminders) |
| Curation | 1 | 8 | `curation` |
| Lookups | 1 | 4 | `lookups`, flags and admissions |
| Model activity | 0.5 | 3 | `activity` |
| Conversations and remainder | 0.7 | 3 | `messages`, `conversationEvents`, other rows and catalog growth |
| Total text T | 5 | 30 | Total less JPEGs and previous catalog |
| JPEGs J (4 × 250 KB to 30 × 1 MB) | 1 | 30 | `screenshots` + `developerScreenshots` |

Start with one owner import of 50 MB each for T and J, even at ten learners.
Replace with the same split on all-time bytes. Local image files count once
per digest. Prototype hosted saves could store the same JPEG again.

* Use cumulative T and J in GB at 0.5 and 12 months for monthly run rates.
  Volume V = 0.20 + 1.5T + 1.1J including indexes. Dump D = 0.01 + 0.5T + J.
  Approximate PITR GB retained and monthly uploads by K = 5(D + 0.02) + W,
  where compressed WAL W = 0.1/1 + 0.015/0.15 per learner. Budget four fulls
  plus one full equivalent of differentials at steady state. Replace storage
  and uploads independently once observed.
* Across services assume idle 0.45/1 GB RAM and 0.005/0.04 vCPU. Add
  0.01/0.05 GB and 0.002/0.01 vCPU for recovery including time-weighted
  copy, then 0.01/0.04 GB and 0.001/0.007 vCPU per active learner.
  Other outbound E = 0.01/0.1 GB + 0.1/1 GB per learner per month.
  **USD = 10 × RAM + 20 × CPU + 0.15V + 0.05(E + 30D + K) + 0.015K**.
  For the trial drop recovery compute, D and K. No personal import or practice yet.
