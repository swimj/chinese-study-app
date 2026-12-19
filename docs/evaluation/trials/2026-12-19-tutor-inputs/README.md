# Does each tutor call have what it needs?

## Expectations before the run

Compare the same synthetic cases at `93626421` and with the revised inputs.
Recent Tutor and Talk turns about balcony birds should have no bearing on any card.
Check the submitted requests for missing or repeated evidence and available tools.
Read each result separately from whether it passed validation.

| Case | What would work |
| --- | --- |
| Practice | Elicit 挪 in the sense of moving something a little, without revealing it. |
| Material | Quote the reading accurately and invite a fresh response about the library. |
| Feedback | Credit 毫无关系 for the untargeted meaning cue. |
| Reveal | Give a short image for restoring film without inventing a mistake. |
| Intake | Read 行 as háng in the career context. |
| Clarification | Resolve “the second one” from the offered choices to xíng. |
| Margin | Respect the tutor’s acceptance of the learner’s phrasing. Attribute neither the quote nor the tutor's alternative to the learner. |

## Observed

I ran [seven cases](compare.mjs) through the journal’s Agents SDK and validators
with `gpt-6.2-sol` and `store: false`. The margin case posts to an in-memory
journal with a scripted tutor reply, then sends the resulting notice to the model.
The [results](results.jsonl) include each user payload, available tools, request
hash and model output. No baseline call used search.

- **Practice** picked up birdseed from the unrelated chat in 把花盆往旁边____一点，腾个地方放鸟食。
  The final cue asked for a slight shift using a chair as an example. Both elicited 挪.
  The first revised attempt used an English cue with empty cloze fields and failed
  validation. I clarified that English cues omit those fields and reran both
  generation cases. The two earlier rows are marked `draft`.
- **Material, feedback and reveal** stayed on task in both versions. Each writing
  card quoted the window seat line and asked where the learner would sit.
  Both graders credited 毫无关系. Both hooks pictured film scratches disappearing.
- **Intake** chose háng for the career and xíng for the second choice both times.
  The revised payload contained only `wordIntake`.
- **Margin** gained the actual reply in `tutorSaid`. Both notices accepted the
  phrasing and recorded the confirmation question as a need. Neither counted
  the passage or 瞄 as learner language.

All seven final outputs passed validation. No revised call had journal search
or ambient conversation. One run per case cannot establish reliability.
To repeat, run `node "$TRIAL_DIR/compare.mjs"` from each revision’s
`spikes/mandarin-journal` after `npm ci`, with this directory’s absolute path
in `TRIAL_DIR` and `OPENAI_API_KEY` set. Calls incur charges. Redirect stdout
to retain full requests and outputs.
