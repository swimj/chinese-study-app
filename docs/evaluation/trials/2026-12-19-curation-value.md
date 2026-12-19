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
