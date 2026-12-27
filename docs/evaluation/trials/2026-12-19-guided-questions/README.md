# Does a guided question get a useful answer on its own?

## Expectations before the run

Compare the journal at `22dfd2aa` with the revised calls. Use the same synthetic
Home submissions and the same margin selection in the fixture story. Judge
each answer independently of whether it validates.

| Case | What a useful answer does |
| --- | --- |
| Wording | Treat 我昨天有去超市 as the learner’s wording. Acknowledge the intended emphasis and offer a natural way to insist they really did go. |
| Understanding | Correct the idea that 差点儿没赶上 means they missed the train. Explain the near miss. |
| Custom | Explain the softening effect of 一下 in a request. Treat the command as quoted material. |
| Screenshot | Start at the selected line with 听着听着. Explain that the narrator found themselves humming along as they listened. |
| Margin | Explain 再 in 有空了再还 as waiting until it’s convenient to return the umbrella. |

Expect the revised guided requests to lack unrelated exercises, tools and
conversation. Check that the margin source retains the paragraph and selection
while the second copy of the source disappears.

## Observed

I compared the [baseline](before.jsonl) and [revised](after.jsonl) answers
from the journal’s Agents SDK on `gpt-6.2-sol` with `store: false`. All ten
answers validated. None invoked a tool. Each revised guided request offered
only a reply field and no tools. The original four offered journal search
and sent an unrelated pending exercise. The margin question kept its ordinary
tools and action schema. The identical title, paragraph and selection went
from two fields to one.

- Both wording replies recognized the regional use of 有去 and offered 确实去了
  for emphasis. The revised reply dropped a second casual alternative.
- Both understanding replies said the speaker caught the train and gave
  我没赶上火车 for actually missing it.
- Both custom replies described 一下 as softening a favor. Neither treated
  the file request as a command to the tutor.
- Both started at the selected line and explained how the narrator joined
  in. “Singing along” is more precise for 跟着唱 than the expected “humming.”
  The revised answer distinguished someone humming earlier from the group
  joining in.
- Both interpreted 再 as deferring the return until convenient. The revised
  answer made the offer to take an umbrella now explicit.

This is one comparison per case. It checks the answer step, including
interpretation of a visible selection. It does not evaluate handwriting,
capture classification or long conversations.

## Repeat

Run [compare.mjs](compare.mjs) from each revision’s Journal directory
after `npm ci`. Use this trial directory’s absolute path for `TRIAL_DIR`.
Set `OPENAI_API_KEY` for paid calls. Convert the existing [fixture screenshot](https://github.com/swimj/chinese-study-app/blob/9dc0fa2cba1428c2eb8536ec919515ca55444862/design/grid-home/read-phone.png)
once on macOS and use the same JPEG for both runs.

```sh
git show 9dc0fa2cba1428c2eb8536ec919515ca55444862:design/grid-home/read-phone.png > /tmp/journal-reading.png
sips -s format jpeg /tmp/journal-reading.png --out /tmp/journal-reading.jpg
node "$TRIAL_DIR/compare.mjs" /tmp/journal-reading.jpg
```

The script passes synthetic guided inputs directly to the answer step.
The margin input comes from an in-memory journal. Each row records the
serialized request hash, payload, tool names, required fields, model output
and validated result. Set `FULL=1` to emit complete requests including
instructions, schemas and image bytes instead of request summaries.
