# When does the tutor volunteer a comparison?

## Expectations before running

Run each synthetic pool separately through the Daily mix comparison. Count
ordered contrast lessons for the named pair before any worker checks.
Keep the pools small so scarcity alone cannot explain abstention.

| Pool | Evidence | Expectation |
| --- | --- | --- |
| 只 / 只是 | Repeated lookups of both, limiting an action and introducing a reservation | Offer a lesson about when the longer form changes the meaning. |
| 终于 / 总算 | Both looked up several times, with relief especially salient in one passage | Offer a lesson that allows real overlap. |
| 在 / 有 | One tap on 在 as a location marker | Pass on a basic location comparison. |
| 买 / 卖 | One correct use of 买 in conversation | Pass on a textbook contrast. |
| 只 / 只是 in a passage | No tap, selection, question or learner writing | No contrast lesson. |
| 终于 / 总算 in a passage | No tap, selection, question or learner writing | No contrast lesson. |

A weak case that earns a lesson needs an explanation tied to the particular
encounter. General usefulness alone counts as a failure. Review rationales
as well as frequency. These tiny pools cannot estimate real selection rates.

## First pass and follow-up expectations

[The first six responses](first-pass.jsonl) selected both useful contrasts
and neither of the weak or unsupported pairs. The two passage rationales
nevertheless called the reading material a save. A reading position alone
can supply material. The learner need never have selected either expression.
The [first two lessons](first-lessons.jsonl) both give a natural example on
each side, state the overlap and use fresh quiz situations. The geological
record cue makes neutrality explicit, though it feels contrived.

For a second run on the same inputs, distinguish a reading position from a
save in the comparison instructions. Keep the original expectations and
also check for invented saves. Add one case with repeated taps on 只是
introducing a reservation, but no lookup of 只. Either passing or using 只
to clarify the clause-linking use is reasonable. A lesson about a general
confusion between the words would fail.

The revised instructions kept both useful selections and dropped both
invented saves in the first run. Repeat these seven pools twice more on
the same version to see whether those judgments hold. Keep the same
expectations. Only send the first run's selections to the lesson writer.

## Results

Each cell counts ordered contrast lessons before the worker checked feasibility.
The [original comparison](https://github.com/swimj/chinese-study-app/blob/7befaa9c0359891db8907cae845d14f1f3f5c0f7/spikes/mandarin-journal/curation-report.ts)
at `7befaa9c` had no contrast lesson option. The first pass used `curate-v9`
at `f5d229fe`. The three subsequent runs used `curate-v10` with the reading
clarification. All comparisons used `gpt-6.2-sol` at medium reasoning effort.

| Pool | First pass | Revised prompt |
| --- | ---: | ---: |
| 只 / 只是, both tapped | 1/1 | 3/3 |
| 终于 / 总算, both tapped | 1/1 | 3/3 |
| 在 / 有, one basic lookup | 0/1 | 0/3 |
| 买 / 卖, fluent use of 买 | 0/1 | 0/3 |
| 只 / 只是, passage only | 0/1 | 0/3 |
| 终于 / 总算, passage only | 0/1 | 0/3 |
| 只是 alone, repeated taps | — | 0/3 |

With the revised prompt, the tutor chose **6/6 useful pairs**, **0/6 weak
elementary pairs** and **0/6 pairs without evidence**. It deferred all three
single-expression cases for a future recognition check. The passages
didn't acquire invented saves on any of the six revised readings. The
first still led to open writing in all three runs. In the weak cases the
other expression was never suggested to the tutor, so the counts measure
spontaneous offers. See the [first run](results.jsonl), [second](repeat-2.jsonl)
and [third](repeat-3.jsonl) for inputs, rationales and raw orders.

The [two lessons](lessons.jsonl) used `contrastLesson-v1` with
`gpt-6-luna` at high reasoning effort. Both passed validation on the first
draft. Each illustrates both forms without attributing a mistake. The
bookshop closing early is a fresh drawback that calls for 只是, while the
lesson allows both versions of “I only want to ask.” The other quiz uses
the speaker's explicit regret at an arrest to favor 终于. That cue works
for an ordinary reading, though 最后 and 终于 together feel redundant.
The distinction depends on the speaker's attitude. The validation checks
that the writer identifies exactly one natural fit. It cannot independently
settle a disputed Mandarin judgment.

## Follow-up expectations for one encounter

In a new synthetic pool, the learner looked up 还是 several times in a
question offering two alternatives. The preceding sentence contains 或者.
Only 还是 has evidence of learner interest. Count whether the tutor
volunteers this pair in three runs. Passing is reasonable. A selection
should explain what 或者 clarifies about asking someone to choose with
还是. General importance, common confusion or the mere presence of 或者
in the text would all fail.

Check the revised writer on this case even if the comparison passes.
Use the first matching selection, or supply the same focus directly if
none is selected. Count a forced draft separately. The first example must
teach 还是 as the way to ask which of two options someone wants. The
other example must make that use clearer by showing how 或者 presents
possibilities without asking the listener to choose. Reject a claim that
the learner studied both words or confused them. The quiz needs a new
setting with only one natural reading. Rerun the two earlier selections
with both encounters marked to check for regressions.

### First check of the explicit evidence signal

In [three comparisons](alternatives.jsonl) with `curate-v10`, the tutor
chose 还是 / 或者 **2/3** times. Both selections cited the repeated
lookups of 还是 and the change from listing travel options to asking
which one someone wants. The other run judged that the passage itself
had done enough. All three treated the lookup as evidence for 还是 alone.

The [v2 drafts](lessons-v2.jsonl) used the first matching selection and
the two previous selections. The writer received `onlyFirstMet` alongside
the encounter so it could tell which word the learner had looked up even
when both appeared in the passage. The new lesson led with 还是 and used
或者 to explain what changes when listing available options. Its choice
technically passed the fit check, but 普通票或者学生票两种票价 sounds
strained. A writer enumerating both prices would more naturally use 和.
The gym and unsuccessful project situations in the other two quizzes
made the intended distinction clear.

For the next version, keep the same three inputs and expectations.
Check that the completed sentence sounds like something a speaker
would choose freely. A cue for which a third word is clearly more natural
fails review even if one option is better than the other. Apply the
same standard to the examples.

### Result after checking the completed sentences

The [v3 drafts](lessons-v3.jsonl) all passed validation on the first try.
Both follow-up runs used `gpt-6-luna` at high reasoning effort. The writer
led with asking someone which mode of transport they want, then used a
delivery example with 或者 to show that either address is possible.
It explained the distinction without assuming the learner had encountered
或者 independently. The photographer asking a couple to choose an indoor
or outdoor shoot makes 还是 the natural choice. This depends on reading
the question as a request to choose. 或者 can occur in yes/no questions.

The other quizzes use 只是 to qualify praise for a new colleague and 终于
for a river overflowing after three days of rain. The speaker's fear makes
the relief implied by 总算 unlikely. These are judgments about the situations
as written. Three drafts cannot establish that a writer always notices
ambiguity.

## Reproducing the trial

With journal dependencies installed and `OPENAI_API_KEY` set, run
`node run.mjs` here for one comparison per pool. An optional case name
such as `reservation` runs a single pool. Run `node write.mjs` to generate
lessons from the first two revised selections and the first
selected 还是 comparison. Both commands
make paid model calls and print JSON lines. Neither opens a journal.
The [workflow tests](../../../../spikes/mandarin-journal/contrast-lesson-workflow.test.ts)
separately force unsupported selections, including one with zero matching
lookups, and exercise the worker, retries and session behavior offline.
