# About attaches a subject to one Tutor message

The learner can attach a subject to one question. The next message uses the current room and recent turns. They can select the subject again to make the link explicit.

Limiting the selection to one message protects the learning record. Reusing 透透气 as the subject of an unrelated question about 散场 would put 透透气 in the [practice evidence](../src/practice/curation-pool.ts) even if the tutor answered correctly.

## Selecting and removing a subject

| Action | What the next message carries |
| --- | --- |
| Ask on practice feedback | The prompt, answer if given, feedback and attempt ID |
| Discuss reflection | The overview and reflection ID |
| Follow up | The capture and completed Tutor reply, including available label and source |
| Point to something in Saved items | The cluster title and visible piece text |

Reopening an exchange from History or reading a completed preview adds no subject. The [preview](../public/tutor-previews.js) highlights the exchange. Opening a waiting question can still select **Reply about …** in an empty composer. Home can also suggest a reply to the latest waiting question.

**×** removes the selection, keeps the draft and focuses the composer. It can suppress the automatic Home reply. The waiting question remains available. Room context still goes along. On a linked practice answer, the composer describes the included answer and feedback because the room itself supplies the attempt ID. On a current practice card the fallback is just the prompt.

## Drafts and delivery

- Starting a fresh Home capture, changing the displayed practice card or leaving the room drops an unused About. Nonblank text or an image keeps it with the draft. Minimizing Tutor and receiving an answer leave it alone. Expiry leaves focus and waiting questions alone.
- The [composer](../public/app.js) checks the destination again after an image uploads. Queuing the message clears About. Retry uses the pending request’s original ID and destination, including after a same-tab reload with session storage.
- A rejection restores the text ahead of any newer draft, the uploaded image and the subject. A newer target takes precedence. The tab can remember uploaded image IDs across reloads. A newly picked file still lives only in memory.

The [page tests in Node](../src/tutor/tutor-ui.test.mjs) check what Ask and Discuss reflection send on the first question and the next. The [browser tests](../browser-tests/tutor-about.spec.mjs) check selection, drafts and recovery on disposable fixtures. A [live comparison](../docs/evaluation/trials/2026-12-22-tutor-about/README.md) checks what the Tutor explains and chooses for practice after the first send.
