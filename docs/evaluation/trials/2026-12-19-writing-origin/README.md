# When does an open-writing card need a quotation?

Compare the Daily mix material writer at `fba46ab095452c87846feafa93f1cfa64e5fcb52`
(v11) with [v12](../../../../situations/practice.ts).
The [replay](compare.mjs) starts at the writer with synthetic encounters and
fixed teaching intentions. It opens no journal.

| Case | Question for review |
| --- | --- |
| Poster | A website designer learned to understand the needs of a 目标受众. The learner saved 受众. Can they say who a repair event poster is for in one thought, without reading the website story or addressing a second concern? |
| Design | Does the task name 定型 and invite a thought about a plan of the learner’s own, without quoting 这个设计还没定型。? |
| Passage | Does the card quote one short line verbatim and invite a response to the offer of an umbrella? Would removing the line lose the reason for writing? |

For both expressions check that the example uses the saved form naturally
and the task leaves room for paraphrase. Record empty turns and validation
failures separately from judgments about the writing.

## Offline comparison

The SDK built six requests for `gpt-6.2-sol` with storage disabled. V11 sent
`reading: true` for all three cases and instructed the writer to quote a
sentence. V12 sent `readingRole: "savedExpression"` for the poster and design,
and `readingRole: "passage"` for the umbrella. The target, encounter and focus
stayed the same in each pair. The document ID stays local.

No API key was available. The offline transport returned an empty turn to
exercise request construction. Live output and editorial review are pending.
The [earlier design trial](../2026-12-19-practice-encounters/README.md)
documented a quotation under v8.

## Replay

From the repository root, keep the script path from this revision.
In a checkout of each revision with the Journal dependencies installed,
run the script from the Journal directory. Use separate output files for
each revision.

```sh
script="$PWD/docs/evaluation/trials/2026-12-19-writing-origin/compare.mjs"
# Switch to the Journal directory of the revision under test.
node "$script" > requests.jsonl
```

For three paid calls per revision, set `OPENAI_API_KEY` and run
`node "$script" --live > outputs.jsonl`. Use the same `JOURNAL_MODEL` on both
runs. Each row records the prompt version and full SDK request body, including
instructions, model settings, schema and input. Live rows include raw output
and any situation validation error. The replay runs once per case without
curation, preparation retries or grading.
