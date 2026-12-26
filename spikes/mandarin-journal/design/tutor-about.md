# About attaches a subject to one Tutor message

The learner chooses a subject to start a thread. Once the first message goes out, the conversation carries the thread. The next message uses the current room and recent turns. The learner can select the subject again to make the link explicit.

## Selecting and removing a subject

| Action | What the next message carries |
| --- | --- |
| Ask on practice feedback | The prompt, answer if given, feedback and attempt ID |
| Discuss reflection | The overview and reflection ID |
| Follow up | The capture and completed Tutor reply, including available label and source |
| Point to something in Scrapbook | The cluster title and visible piece text |

Opening Tutor or reading a completed preview adds no subject. The [preview](../public/tutor-previews.js) highlights the exchange. Opening a waiting question can still select **Reply about …** in an empty composer. Home can also suggest a reply to the latest waiting question.

**×** removes the selection, keeps the draft and focuses the composer. It can suppress the automatic Home reply. The waiting question remains available. Room context still goes along. On a linked practice answer, the composer describes the included answer and feedback because the room itself supplies the attempt ID. On a current practice card the fallback is just the prompt.

## Drafts and delivery

- Starting a fresh Home capture, changing the displayed practice card or leaving the room drops an unused About. Nonblank text or an image keeps it with the draft. Minimizing Tutor and receiving an answer leave it alone. Expiry leaves focus and waiting questions alone.
- The [composer](../public/app.js) checks the destination again after an image uploads. Queuing the message clears About. Retry uses the pending request’s original ID and destination, including after a same-tab reload with session storage.
- A rejection restores the text ahead of any newer draft, the uploaded image and the subject. A newer target takes precedence. The tab can remember uploaded image IDs across reloads. A newly picked file still lives only in memory.

The [page tests in Node](../tutor-ui.test.mjs) check what Ask and Discuss reflection send on the first question and the next. The [browser tests](../browser-tests/tutor-about.spec.mjs) check selection, drafts and recovery on disposable fixtures. A [live comparison](../../../docs/evaluation/trials/2026-12-22-tutor-about/README.md) checks what the Tutor explains and chooses for practice after the first send.

## Reproduction before the change

These steps and screenshots describe the old behavior observed in Chromium with the [offline fixture](../RUNBOOK.md#start-on-the-fixture) at `1ad563d9`. On desktop (1320 × 850), start on Home with Tutor closed.

1. Choose **Ask a question**, enter “How do I use 透透气?” and press Enter. Click the reply **preview**. This alone selects the exchange.
2. In Tutor send “Does it work indoors?” Leave Tutor open.
3. In Home’s **Your question** field send `How do I use ___?` five times, substituting 报备, 鸟食, 分心, 挪 and 散场 in order. Wait for each answer. Each Home request was a fresh `capture` without the selected source. All ten turns entered Tutor.
4. In Tutor type “Can a meeting 散场?” and send. Then press the bar’s × and send the same question again.

| After the first follow-up | Before sending about 散场 | After sending |
| --- | --- | --- |
| ![The sent question and bar both name 透透气](tutor-about/follow.png) | ![The latest exchange and draft say 散场 while About still says 透透气](tutor-about/stale.png) | ![The new 散场 question is filed under 透透气](tutor-about/sent.png) |

Step 4 sent this `POST /api/action` (omitting `id` and `expectedLastTurnId`). The last-turn check passed because the browser had seen the latest answer.

```json
{
  "type": "tutor",
  "message": "Can a meeting 散场?",
  "surface": "home",
  "sourceLabel": "How do I use 透透气?",
  "source": "How do I use 透透气?\nTutor: 透透气 (tòu tou qì) means to get some air. 我想出去透透气 works even when what you really want is a change of scene."
}
```

After × the request had `source: "Journal"` and no `sourceLabel`. The demo answered about 散场 both times.

## Where the old mistake travelled

- **Answer.** Replaying [ask.buildInput](../situations/ask.ts) offline with the recorded history put 透透气 in the current `source` despite the [last eight turns](../history-view.ts) covering only 鸟食 through 散场. After × the stale source still appeared on two recent turns. [Recall](../tutor.ts) can retrieve older turns. A Chat source adds up to six recent Talk turns. Fresh Home questions omit the inline Tutor window.
- **Record.** For ordinary asks both `journal.body.tutor` turns kept the resolved `source` and any `reference`. The learner turn also kept `sourceLabel`. The `ask` event kept surface, optional `ref`, text, `context.respondingTo` and `tutorSaid`. `respondingTo` takes the first 600 characters.
- **Practice.** Running [collectCuration](../curation-pool.ts) and [curationView](../curation-view.ts) on the fixture put 透透气 in both the 散场 question’s evidence and candidate material. Curation takes up to 400 characters of `respondingTo`. [Language notices](../situations/notice.ts) use it to interpret learner text. A save can copy the source, as can a practice request’s `encounter`. Whether this changes a judgment or exercise is untested.

The [hosted Journal](hosted-service.md) uses the same Tutor selection and follow-up code.
