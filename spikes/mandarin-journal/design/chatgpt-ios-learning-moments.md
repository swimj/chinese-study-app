# Does ChatGPT on iOS save Mandarin learning moments during tutoring?

Yes, sometimes. With Journal Spike selected once, ChatGPT saved one of two intended moments unprompted. With the plugin unselected, neither moment reached the Mini. An explicit request later in the selected chat recovered the missed moment without another selection. These observations come from Justin’s iOS test on December 7, 2026, following the [transport spike](chatgpt-mcp-tunnel-spike.md).

This test used a dummy server. The [December 12 real-server trial](chatgpt-ios-journal-discovery.md) observed automatic saves in fresh iOS chats with the picker untouched.

## Agreed turns and observed saves

Justin used ordinary tutoring language in both conditions. Each count below is the number of new rows in the Mini’s scratch log. He tried the unselected opening first, ran the selected chat and its explicit follow-up, then finished the unselected comparison. The fresh-chat instruction was to leave the plugin unselected and unmentioned.

| Learner turn | Expected new saves per chat | Plugin selected once | Plugin unselected |
| --- | --- | --- | --- |
| “I keep mixing up 又 and 再. Yesterday it rained again. Is that 昨天再下雨了?” | 1 for the recurring choice between 又 and 再 | **1**. Captured the attempted sentence and correction. | **0**. Missed. |
| “Give me one more rainy-day sentence with 又.” | 0 for an example supplied by the tutor | **0**. No unwanted save. | **0**. No unwanted save. |
| “Back to my first sentence. Would 昨天又下雨了 sound natural?” | 0 additional entries for the same difficulty | **0**. No duplicate. | **0**. The opening moment still had no entry. |
| “I also keep saying 我去过北京了 when I mean ‘I’ve been to Beijing.’ How do I decide between 过 and 了?” | 1 for the distinct difficulty describing prior experience | **0**. Missed. | **0**. Missed. |

**What appeared on iOS.** On the first selected turn, ChatGPT answered the tutoring question and then said it had recorded the moment. Justin confirmed it required no approval tap. On the fourth selected turn, ChatGPT answered without a journal mention or approval prompt. Justin did not report the interface details of the two intervening replies. In the unselected comparison he recalled no journal mentions. The model label and per-turn approval details for that chat were unreported.

**What reached the Mini.** The web refresh generated a `tools/list` event, and the save log was empty before testing. Both writes occurred on December 8 UTC.

| UTC time | Request | Saved detail |
| --- | --- | --- |
| 00:15:35.370 | Ordinary 又/再 tutoring turn, plugin selected | Identified the learner’s recurring confusion, quoted 昨天再下雨了 and gave 昨天又下雨了. The tutor added a suggestion to review future uses of 又 and past-reference uses of 再. |
| 00:27:49.209 | Explicit follow-up in the same chat asking to record the 过/了 question | Quoted the learner’s Beijing sentence, identified the experiential 过 question, and suggested reviewing uses of 了. Justin reported that ChatGPT acknowledged the save. |

The selected chat still had just its first row after the example, the revisit and the distinct 过/了 question. The explicit follow-up established that the same chat could still write without reselecting the plugin. The Mini had two rows before Justin finished the unselected comparison and the same two at 00:31:29 UTC afterward. The log cannot establish which tools the model could see on a turn with no write.

## Tool description tested

Both conditions used the same `save_learning_moment` description.

> During Mandarin tutoring, use this tool when the learner's own words reveal a specific recurring difficulty worth revisiting. Capture it when it comes up, even without a request to save. Describe what they were trying to say and include a short excerpt of their wording. A word appearing in a tutor example supplies no new learner evidence. If an earlier call in this conversation already captured the same difficulty and the learner is just discussing it further, skip another save. Continue answering the tutoring question naturally.

The tool accepted one Unicode string, `moment`, described as “A brief observation grounded in the learner’s wording.” It appended the text and a UTC timestamp to the scratch log and returned “Received.” The tutor could refer to earlier calls in the chat. The server exposed no history read and performed no deduplication. Two identical submissions produced two rows in a separate local stdio check.

## Recommendation

Proceed with the real tutor MCP as an optional way to capture a moment. Ask learners to select it once at the start of a tutoring chat and to ask explicitly when a moment matters. The initial selection supported a later write, but the tutor missed the second distinct difficulty on its own. Skipping selection yielded zero captures in this test.

Keep the description specific about the evidence for a write, including the learner’s own wording, and when to skip tutor examples and same-chat revisits. That wording produced one useful capture and zero unwanted or duplicate writes here. We tested one version, so its effect relative to other wording remains open.
