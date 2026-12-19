# Does rating each group help the tutor choose practice?

## Criteria set before requesting outputs

Start from [curation-report.ts](../../../spikes/mandarin-journal/curation-report.ts)
at `22dfd2aa`. In both arms drop standalone revision and tell the tutor to
keep an unsupported intention out of the order with its objective and reason.
Preserve the sequence of reading the encounter, grouping related evidence,
weighing the capability against the next step and ordering the strongest
openings. A requires the existing high/medium/low field. B drops just that
field. Both still ask for the same educational judgment in prose.

Run three paid dry runs per arm on each closed snapshot. Freeze the cutoff
and verify identical tutor inputs within each pool. Use the fixture and an
independent SQLite backup copy, both without lookup sidecars.

- Compare every pair within A, within B (three each) and across arms (nine).
  Use mean Jaccard overlap of selected candidate IDs, including joined
  members. For order, average the overlap of the first 1, 2, …, 10 group
  heads divided by prefix size, stopping at the shorter order. Check lengths
  separately. Higher scores mean closer agreement.
- Flag a drop of more than 0.15 in either score for B versus A, or across
  arms versus the mean of the two within-arm scores. Inspect shifts in
  grouping and the top picks before attributing a difference to quality.
  Flag a fall of over a quarter in mean selections or repeated invalid plans.
- On the fixture, look for 分心 (an explicit save after a gap) near the
  front. Watch for standalone drills on the natural answers C16–C18.
  On the copy, track corrections and explicit saves eligible for first
  lessons as strong signals. Watch for isolated observations without a
  target, read check or teaching receipt getting practice on their own.
  Count members at their group's rank. Flag losing 分心 from the top five
  or promoting weak cases in at least two more B runs than A, or losing
  at least two strong copy candidates on average from the top ten.
- Remove the rating if both pools show no meaningful loss. Keep it with
  explicit guidance and a reader if evidence is missing, a concern remains
  unexplained or a repeatable regression appears. A single swap is weak
  evidence. These are practical thresholds for a small trial.

**Fixture correction before sampling the full pool.** The SQLite-only
fixture omits four lookup candidates. Count its first A request as a pilot
and use the complete fixture with its matching ledger for all six measured
runs. The same three learner lines (events 11–13) are now C20–C22.
The backup has no matching ledger.

## Runs on 19 December 2026

The journal's `--dry-run --api` path used OpenAI Responses,
`gpt-6.2-sol`, medium reasoning and `store: false`. Each arm ran in a
temporary source copy with the dry run's `curationPool` date pinned to
`2026-12-19T08:50:00.000Z`. Only the Zod `value` line differed between
the two requests' schema sources. Costs below are USD estimates from
[the journal meter](../../../spikes/mandarin-journal/activity-pricing.ts)
using returned token counts, rounded per row. The excluded SQLite-only
pilot cost $0.0596 (29 candidates, 8 selected).

### Fixture

The 33 candidates included the lookup ledger. The order shows numeric
parts of candidate IDs. A plus joins members of one group, head first.

| Run | Selected | Deferred | Declined | USD | Order |
| --- | ---: | ---: | ---: | ---: | --- |
| A1 | 11 | 7 | 5 | 0.0713 | 3+28 4 1+16+20 7 12 14 15 2+30 10 11+17+31 5+23 |
| A2 | 10 | 7 | 7 | 0.0712 | 3+28 4 1+16+20 12 7 14 15 2+30 10 11 |
| A3 | 9 | 7 | 7 | 0.0716 | 3+28 4 7 1+16+20 14 15 12 2+30 5+23 |
| B1 | 9 | 7 | 7 | 0.0670 | 3+28 4 1+16+20 7 14 15 12 2+30 10 |
| B2 | 10 | 6 | 7 | 0.0722 | 3+28 4 1+16+20 14 15 7 12 2+30 10 32 |
| B3 | 10 | 6 | 7 | 0.0710 | 3+28 4 14 15 1+16+20 12 7 2+30 10 32 |

All six chose 分心 for a refresh first and 报备 for a lesson second.
Each kept 只 and 只是 together and deferred the comparison with a reason
to teach both uses together. None drilled the three natural answers on
their own. C20 supplied evidence for the requested 让人觉得 practice.
Two A runs included 鸟食, already used naturally. Two B runs instead
ended on an open writing opportunity from another passage. Both arms
picked 散场 every time. B consistently proposed checking recognition
after lookups in two readings, while A twice proposed teaching the word.
The dry run stops before card generation or grading.

### Follow-up rule set after the first six copy runs

The private pool crossed the order threshold. Within-arm prefix agreement
fell from 0.891 to 0.647. Seven heads appeared in every top ten and every
top-three choice came from those seven. Strong cases stayed in the top ten,
but the first few ranks matter when practice can stop after a single card.

Repeat on this same copy with three more runs per arm. Report the first and
second batches separately and all six runs per arm together. Keep the
rating with a defined use if the order drop above 0.15 recurs in the
second batch or persists in the combined scores, or if the other checks
raise unresolved concerns. If it does neither and the strong and weak
checks remain clean, treat the initial drop as insufficient evidence of
a meaningful loss.

### Journal copy

The 18 December backup supplied 181 candidates. Each run formed 136 groups.
Five candidates had a correction available or an explicit save with a first
lesson available. Twenty had only an observation, without a target, read
check or teaching receipt. The last two columns count strong candidates
among the first ten groups and isolated observations selected alone anywhere.

| Run | Selected | Deferred | Declined | USD | Strong | Isolated |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A1 | 35 | 46 | 55 | 0.3936 | 2 | 0 |
| A2 | 34 | 46 | 56 | 0.1382 | 2 | 0 |
| A3 | 35 | 44 | 57 | 0.1291 | 2 | 0 |
| B1 | 33 | 47 | 56 | 0.3856 | 2 | 0 |
| B2 | 35 | 44 | 57 | 0.1384 | 2 | 0 |
| B3 | 34 | 44 | 58 | 0.1294 | 2 | 0 |
| A4 | 34 | 45 | 57 | 0.1348 | 2 | 0 |
| A5 | 34 | 46 | 56 | 0.1413 | 2 | 0 |
| A6 | 34 | 45 | 57 | 0.1362 | 2 | 0 |
| B4 | 34 | 46 | 56 | 0.1301 | 2 | 0 |
| B5 | 34 | 46 | 56 | 0.1313 | 2 | 0 |
| B6 | 34 | 46 | 56 | 0.1277 | 2 | 0 |

### Agreement and decision

Each cell gives mean selection overlap / mean order agreement. Model,
effort, instructions and serialized tutor input matched within each pool
for A and B. Every response passed the dry-run validator.

| Pool | Within A | Within B | Across |
| --- | ---: | ---: | ---: |
| Fixture | 0.7685 / 0.9223 | 0.9524 / 0.9139 | 0.7836 / 0.9014 |
| Copy 1–3 | 0.9504 / 0.8907 | 0.9127 / 0.6474 | 0.9020 / 0.7544 |
| Copy 4–6 | 0.9506 / 0.8839 | 0.9249 / 0.7982 | 0.9040 / 0.7695 |
| Copy 1–6 | 0.9455 / 0.8902 | 0.9263 / 0.7395 | 0.9011 / 0.7683 |

**Keep `value` with a specific use.** On the copy the second batch's
order gap shrank to 0.086, but the pooled gap over 15 pairs per arm
was 0.15064, just above the predeclared 0.15 threshold. The 36 cross-arm
pairs show substantial agreement. No strong or weak signal tripped a
threshold. The result is borderline. More consistent ordering alone
cannot tell us which order teaches better. In particular, every top-ten
group in the first three rated copy runs received the same high rating.
These comparisons share runs, and two pools give limited evidence.

The final prompt uses lasting usefulness to distinguish worthwhile skills
with similar immediate gains. The tutor can defer even a highly transferable
skill. A reviewer can now see the rating alongside the rank and rationale
in private trace and in detailed preview output. Serving follows the order.

### Checking the guided prompt

These follow-up fixture calls used the same input and model after the
rating decision. They check how the new instructions read in practice.
They do not enter the A/B scores.

- With the new scale and instructions to keep the objective and choose
  the closest introduction when deferring, three runs selected 10, 10
  and 8 groups ($0.0502, $0.0467, $0.0473). All put 分心 first. Twice
  the tutor rated 只 versus 只是 high and deferred it pending joint teaching,
  while selecting medium-rated 报备 second. Once it ranked that contrast
  second for direct practice despite having no target for typed recall.
- Looking back at the copy, all twelve A/B runs had two selected direct
  contrasts each without targets. This is a shared preparation risk
  independent of the rating comparison. A writing source alone cannot
  support direct contrast practice. The prompt now gives that example
  when explaining deferral.
- Three more runs with the deferral example selected 10, 9 and 10
  groups ($0.0457, $0.0427, $0.0460). All placed 分心 and 报备 first
  and second, kept the comparison high and explained the deferral.
- A final run ($0.0524, 8 selected) narrowed the example to *direct*
  contrast practice to leave reminders alone. It produced the same
  first two choices and deferred the high-rated comparison with its
  reason. Only the fixture received the guided prompt. Whether the
  copy's unsupported contrasts would also defer remains unverified.

The 18 measured A/B calls cost an estimated $2.5401. Including the pilot
and seven guided checks, the 26 calls cost **$2.9306**. Cache use varied
between calls. The estimates measure this trial's cost, with little basis
for predicting savings from changing the schema.

## Repeating the comparison

Use the [dry-run procedure](../../../spikes/mandarin-journal/RUNBOOK.md#preview-tutor-led-practice-curation)
in two temporary checkouts with the same dependencies. Start with the
`curate-v7` schema and the instructions from `22dfd2aa`. In both, replace
the last two sentences of the paragraph starting “Choose the introduction”
with the original trial wording below.

> If a useful skill needs a step the journal cannot prepare yet, keep its objective, name the introduction it would need, leave it out of order and explain what is missing in the rationale.

Keep the `value` property of `opportunity` in A and omit it in B. Use one closed database and
its matching sidecars for both checkouts. Pin `new Date()` in the preview's
`curationPool` call to the same ISO instant appropriate for that snapshot.
Keep all reports private. Use distinct paths for each paid request.

For example, run the following in each journal directory with
`ARM` set to A or B, `JOURNAL_DB` exported as the absolute copy path,
and `OUT` set to a common private directory for that pool.

```sh
for n in 1 2 3; do
  JOURNAL_MODEL=gpt-6.2-sol npm run journal:curate -- --dry-run --api --out "$OUT/$ARM$n.json"
done
```

From the repository root, run the [scorer](2026-12-19-curation-value.mjs)
with rated reports first and the same number of unrated reports second.
It checks inputs, prompt, settings and group fields before reporting pair
means. Inspect the candidate evidence and leading picks separately.

```sh
node docs/evaluation/trials/2026-12-19-curation-value.mjs "$OUT"/{A,B}{1,2,3}.json
```
