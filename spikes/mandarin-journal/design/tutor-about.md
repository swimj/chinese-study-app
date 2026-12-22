# How long should Tutor remember “About”?

**What do the bar and × do?** “About” attaches the selected subject to **every** ordinary Tutor send until something clears or replaces it. Either × removes the selection, keeps the draft and can stop Home from automatically targeting a waiting question. The question stays open. Tutor still receives room context and recent turns.

**When should it expire?** Use it for one send. Before then, clear it on a fresh capture, card change or room exit unless it belongs to unfinished text or an image.

**Should it stay?** Yes, while composing. It identifies offscreen material and lets the learner detach it. Sent messages already show a label or link.

## Five topics behind

Observed in Chromium with the [offline fixture](../RUNBOOK.md#start-on-the-fixture) at `1ad563d9`. On desktop (1320 × 850), start on Home with Tutor closed.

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

## What selects a subject today?

**O** = observed in the fixture, requests or SQLite. **C** = code inspection. The last column is a design judgment. [Composer and navigation](../public/app.js) · [Previews](../public/tutor-previews.js) · [Reply targets](../public/capture.js) · [Server resolution](../journal.ts)

| Entry | Visible cue and request → saved subject | What the bar adds |
| --- | --- | --- |
| O · Practice feedback → Ask | “About your practice answer” or “the revealed answer”. Practice sends prompt, answer if any, feedback and attempt ID → linked exercise and result. | Confirms inclusion but hides **which** card. |
| O · Talk → Discuss reflection | “About this reflection”. Chat sends overview and ID → linked overview, takeaways and selection. | Distinguishes reflection from conversation. A short quote would identify it better. |
| O · Follow up on a completed capture | “About” + capture text. Capture and Tutor answer, Home surface, no reference ID. C · Includes available label/source, 12,000 characters total. Photo fallback is “your photo”. | Repeats a nearby exchange but identifies an older one after scrolling. |
| O · Open a preview, question alert or View/Next question | Empty composer → Reply for a waiting clarification, Follow up’s subject for a completed capture. C · Otherwise just opens. | Highlight shows what opened. About reveals what the next send will include. |
| O · Scrapbook → Point to something → pick | “About” + short lead. Cluster title and visible piece text, Home surface, no piece ID. | Strongest case. The item may never appear in the conversation. |
| O · Reply, Home’s question link or automatic Home reply | “Reply about …” placeholder with its own ×. Home sends the label as source plus `captureQuestionId` or `wordReplyTo` (intake and request IDs). | No About. The placeholder disappears under typed text. The × remains. |

O · Text replies resume a capture, link back to it and resolve the question, or record the word as source and the choice in intake history. C · Word suggestions send directly. Image replies use ordinary ask with clarification context and leave word choices open.

## What survives?

C · `tutorDestination` prefers About (`ui.tutorContext`) over Reply (`ui.tutorReply` or a Home default), then falls back to the room. Choosing either target replaces the other. Both × buttons call `clearTutorTarget`.

| Event | About | Reply |
| --- | --- | --- |
| O · Send | Text clears. Subject stays. | Targeted send clears it. C · Rejection can restore it. |
| O · New capture or Tutor turns arrive | Stays, even after the original leaves recent history. | An empty Home composer suggests the **last turn** only if it’s a waiting question. Typing pins it across newer questions. C · Attaching does too. |
| O · Change rooms | Clears unless there’s nonblank text or an image. | Automatic suggestion disappears away from Home. Chosen reply travels even empty. |
| O · Next card | **Continue** in a session kept the old ID. **Older** from Recent feedback cleared it unless drafting. C · Within Practice only leaving the matching attempt page triggers that check. | C · No card reset. |
| O · Minimize or phone Back, reopen | Stays. C · Scrapbook highlight clears. | Stays. Opening a question alert can select anew. |
| O · Reload same tab | Session storage restores subject and text. A freshly picked image disappeared, leaving About. | Chosen reply and dismissal survive. C · Only uploaded image IDs can persist. |
| O · Select again | Follow up retargets a draft. Opening a preview with an image preserved it. | Reply and Home’s question link retarget text. View question protected it. C · A specific word route with no match clears Reply. |
| O · Either × | Clears both targets, keeps text and refocuses the field. C · Image stays. | Suppresses Home’s latest eligible default, even when clearing an older target. The question stays open for explicit Reply. |

**Room fallback after ×.** O · Home sends Journal. Talk sends the title and last two lines. Reader sends a passage and reference. Current Practice sends the prompt. **Recent feedback still sends the attempt ID**, restoring the same answer on the server. C · Other rooms send their labels. Scrapbook and Library use Home as surface.

## Where the mistake travels

- **Answer.** O · Replaying [ask.buildInput](../situations/ask.ts) offline with the recorded history put 透透气 in the current `source` despite the [last eight turns](../history-view.ts) covering only 鸟食 through 散场. After × the stale source still appeared on two recent turns. C · [Recall](../tutor.ts) can retrieve older turns. A Chat source adds up to six recent Talk turns. Fresh Home questions omit the inline Tutor window.
- **Record.** O · For ordinary asks both `journal.body.tutor` turns kept the resolved `source` and any `reference`. The learner turn also kept `sourceLabel`. The `ask` event kept surface, optional `ref`, text, `context.respondingTo` and `tutorSaid`. C · `respondingTo` takes the first 600 characters.
- **Practice.** O · Running [collectCuration](../curation-pool.ts) and [curationView](../curation-view.ts) on the fixture put 透透气 in both the 散场 question’s evidence and candidate material. C · Curation takes up to 400 characters of `respondingTo`. [Language notices](../situations/notice.ts) use it to interpret learner text. A save can copy the source, as can a practice request’s `encounter`. Whether this changes a judgment or exercise is untested.

C · [Hosted](../hosted/public/journal.js) scopes Tutor follow-ups to a saved piece and lacks this shared selection.

## Choice for the next build

| Option | “Does it work indoors?” | Cost |
| --- | --- | --- |
| Remove bar and explicit source | Relies on recent turns or room alone. Older captures and pointed pieces may be missing. | Frees phone space. Hiding only the bar would leave invisible carryover. |
| Keep until unrelated activity | Keeps exact links through several follow-ups. | New capture or card is detectable. A topic switch typed in Tutor is easy to miss. |
| Show subject only on sent messages | Keep the first attachment, then rely on history or offer “Ask again”. | Saves space but reveals a wrong attachment after saving. |
| **One message with visible subject** | First send has exact evidence. Immediate follow-ups have history. Re-select for a distant or ambiguous one. | Costs one row while composing. Subsequent questions can lose an exact link. |

I’d choose one message because the last pair already carries the source twice. Repeating it on every send turns a guess about continuity into a saved association.

**Smallest build.** In [app.js](../public/app.js), consume About when queuing its send. Keep the pending destination for retries and restore on rejection without overwriting newer work. Apply the expiry rules above to empty composers. Use capture and card changes as signals, since the Tutor’s own answer can also add a turn. Avoid calling the × handler on expiry because it also dismisses replies. Test the reproduction, retries and drafts on desktop and at 375 px, where Tutor hides the room.

**Open decisions.** Should reading a preview select a subject? I’d require Follow up for completed captures. Should × on feedback suppress the attempt ID? I’d keep the fallback and make it visible.

**Quality check still needed.** No paid calls ran. Compare a second “Why?” and a switch to 散场 with and without the explicit source on a live model using synthetic examples. Check which subject it explains and uses for a subsequent “Can we practise that?”
