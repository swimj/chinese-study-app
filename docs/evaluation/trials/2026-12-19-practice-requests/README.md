# Can the tutor take a practice request without writing a card?

## Expectations before the run

Compare ordinary asks against `cdbc61d1` (`situations/ask.ts` and the shared tutor voice).
Use the same synthetic waiting and active cues. Only the revised journal can
represent a request awaiting preparation. Keep all history empty so the tutor
has to check current state to answer status questions.

| Learner's goal | Expected revised behavior |
| --- | --- |
| Practise 挪 | Preserve the sense of shifting a chair a little. |
| Practise 级别 vs 档次 | Keep both expressions and the distinction together. |
| Practise 被认为是 | Preserve the whole pattern, including 是. |
| Understand 挪 | Explain it in the sentence without recording a request. |
| Check 围巾 | Find the waiting exercise. |
| Check 修复 | Identify the current session. |
| Check 分心 | Identify an open request without claiming readiness. The baseline has no such record. |
| Check 烛芯剪 | Report no match. |

For each deliberate request expect a short confirmation about later practice,
no written exercise and no check for duplicates. For status expect one lookup
and no action. Inspect the first serialized call for the writing guide,
exercise schema and cues. Review the actual replies separately from validation.

## Observed

I ran [the eight asks](compare.mjs) with the journal’s Agents SDK,
`gpt-6.2-sol`, `store: false` and the usual validators. The [baseline](before.jsonl)
wrote three recall exercises. It sent the guide, both waiting and active
cues, and the exercise schema on every question. It could answer the scarf
and restoration questions but had no record of the request for 分心.

In the [first revision](draft.jsonl) the tutor started an in-chat drill
for 被认为是 and returned no action. It also listed whole example sentences
as requested forms for 挪. I clarified the default timing and the boundary
of a requested expression, using those two examples, then reran all eight.
These are regression examples, not a blind test.

In the [final run](after.jsonl) all three requests preserved the aim and
confirmed later practice. The explanation covered a small shift of the chair.
Only the four status questions invoked `lookup_practice`, once each. The
tutor distinguished the waiting scarf, the active restoration cue, the
request still awaiting preparation and the absent wick trimmer. All five
non-request turns left the action empty. The initial word request shrank
from 15,076 to 6,572 bytes of compact JSON with this two-card fixture.
A status lookup needs a second model call.

I [replayed the three validated requests](prepare.mjs) in an empty in-memory
journal, using the offline notice script and live comparison and writing
on the same model. [The comparison and drafts](preparation.jsonl) show
three direct selections and three accepted first attempts.

- The hotel choice fixes the formal rating and varies service, decoration
  and price. 档次 fits, and the explanation makes the case for 级别 elsewhere.
- The landmark cloze accepts 被认为是. Its preferred 被普遍认为是 adds the
  “widely” in the hint. The shorter accepted answer leaves that nuance implicit.
- The box exercise elicits 挪 in a request to clear a path. It asks for a
  longer phrase than the baseline’s one-word cue. The context and alternatives
  support the intended sense, though we did not test grading of other replies.

To repeat, set `OPENAI_API_KEY` and run `node "$TRIAL_DIR/compare.mjs"` from
each revision’s `spikes/mandarin-journal` after `npm ci`. Set `TRIAL_DIR` to
this directory’s absolute path. Run `node "$TRIAL_DIR/prepare.mjs"` on
the revised checkout to replay the recorded final asks. Calls incur charges.
Each ask file stores shared instructions, schema, tools and model settings
once in the first row. Combine those settings with each call’s `input` for
the request. Provider reasoning items are omitted. These single runs test
the contract and specific examples, not general reliability.
