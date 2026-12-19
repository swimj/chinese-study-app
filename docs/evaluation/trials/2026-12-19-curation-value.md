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
