# Conversations, tutor decisions and their effects

The same sentence can become a chat message, a question for the journal tutor, or material for practice. The entry point determines who answers, where the exchange is saved and which later actions it can cause. [Architecture overview](../../ARCHITECTURE.md)

## Home, chats and the tutor

**New chat** opens a window in the bottom bar. Desktop Home opens an exchange in Stash’s place. The **Ask** window in other rooms shares the tutor draft. In Read it shows the questions for the current reading. **Stash anything** on Home accepts words, lines, photos, questions and free input. All three send actions to the journal. The chat partner and journal tutor each have their own message history in `journal.body`. [Browser action dispatch](../../public/app.js) · [Journal action handlers](../../src/journal.ts)

```mermaid
flowchart TD
    Q["public/chat-rail.js · New chat<br/>POST /api/action · newThread"] --> T["journal.body.threads"]
    K["Chat<br/>POST /api/action · chat"] --> F["src/tutor/tutor.ts · friendTurn"] --> T
    H["History · Resume chat<br/>POST /api/action · selectThread"] --> T
```

[Reading questions](../../src/reading/questions.ts) joins the reading’s Tutor exchanges and answered margin questions in time order, breaking ties by event sequence. The browser receives positions in the two existing records. Margin links still use the original annotation ID. Standalone notes and deleted annotations stay out of this view. The answering model gets the last four exchanges for that reading, including the quoted words and sentence for earlier word questions. The current selection still includes its own notes and discussion. Explicit recall can still search the journal.

The [chat bar](../../public/chat-rail.js) lists threads with `quickChatAt` and no `hiddenFromBar` flag. **New chat** creates a thread and the first message gives it a title. Closing removes an empty chat. A chat with messages stays in the [journal](../../src/journal.ts). Opening it again with `selectThread` and `quick: true` restores it to the bar across devices. Older topic and reading chats join the bar when opened.

The window reads `GET /api/threads/:id`. Each send names the thread and its expected last turn. Drafts and open windows belong to the browser tab. Links to messages and margin discussions reopen the window at the message. Links to stored reflections open the chat they concern. The Journal keeps reflection takeaways and tutor observations for background use.

```mermaid
flowchart TD
    H["public/capture.js<br/>POST /api/action · capture"] -->|guided or free| C["src/journal.ts · handleHomeCapture"]
    H -->|free input with a bare URL| I["Reading importer"]
    H -->|Just keep it| S["Saved note in History"]
    H -->|explore now or later| P["Saved photo and pending question"]
    P -->|background| E["photoExplore · reply on the photo"]
    E -->|learner chooses a word| W
    C -->|word| W["src/intake/word-intake.ts<br/>journal.body.wordIntakes"]
    C -->|ask or clarify| U["journal.body.tutor<br/>global Tutor conversation"]
    W -->|progress and reply| U
    A["Tutor · POST /api/action · tutor"] --> U
```

### Images in a conversation

Chats and Tutor accept one image per turn, with or without typed text. The [composers](../../public/chat-images.js) share [image preparation](../../public/images.js) with Home. Selecting or pasting a file keeps the preview in memory until Send. After upload, the tab can replay the pending action with its original ID and attachment ID. The turn stores the attachment ID beside the learner’s exact text. A picture alone leaves that text empty and supplies no language for a notice. The first such message titles a new chat “Shared image”.

Only the answering call receives the pixels. The [conversation partner](../../src/tutor/tutor.ts) can see the latest earlier image among its last 12 turns in this thread. The [Tutor](../../src/tutor/situations/ask.ts) uses the last 8 Tutor turns, matching the selected reference when present. Both receive at most one earlier image plus the new one. A picture answering a capture question goes directly to the Tutor with that question and its original capture, which takes the earlier image slot. A picture in a word clarification opens a discussion of the word and leaves the intake choice open. A picture alone authorizes no save or practice request.

### Home capture

Home uploads images via `POST /api/attachments`. For **Photo or screenshot**,
`capture` with `photoPath` set to `explore` or `later` first verifies the
learner’s attachment and commits the photo, original note and pending
question with the receipt. Hosted stores these optional fields in the
existing saved item body. A [photo session](../../src/intake/photo.ts)
owns its turns, including their normalized regions, locally quoted image
evidence and any links to saved word IDs.

The worker loads the owner’s image and runs [photoExplore](../../src/tutor/situations/photo-explore.ts)
with the current question and up to four earlier exchanges about that
picture. One vision call produces the reply, evidence and optional word
and question. It has no tools. Only a matching pending ID can commit.
Pending work resumes on restart. Failure retains the question for
`retryPhoto`. The browser polls during pending work. `photoReply` checks
the last turn and records learner input as a capture. Image evidence
stays out of production notices. `photoSeen` clears the invitation in
History. `photoLink` takes the expression from a stored reply, saves the
shown usage and sends it to ordinary admission only on first link.

Both photo paths add a background vision call compared with a passive
save. Saving waits for the upload and commit. The first observation waits
for model time and the next progress refresh. Each follow-up or retry
takes one more vision call. For illustration, 2,000 uncached input tokens
and 200 output tokens cost $0.006 at the [recorded standard rates](../../src/activity/activity-pricing.ts)
for the default tutor. Actual image sizes, context and latency vary.
Check Model activity for measured usage.

For a line, **Tutor options** calls the [guide](../../src/intake/capture-guide.ts)
at `POST /api/capture-guide`. **Just keep it** writes a note and capture
event with the same ID. Old clients can still keep a picture without
analysis or send a guided photo question with its selection. An explicit
word save starts or reuses intake. A direct question goes to `ask`.
Choosing a question about a line creates a `captureTask`.

[Guided answers](../../src/tutor/situations/guided-ask.ts) appear as `guided-ask-v1` in Model activity. A guided answer cannot request a journal action. The journal saves the exchange in Tutor. For **Check my wording**, the `ask` event attributes the line to the learner. For other guided questions it keeps the line as context and records only the learner’s own response as their text. [Before and after examples](../../docs/evaluation/trials/2026-12-19-guided-questions/README.md)

Free input hands a bare web URL to the reading importer. The later `importReading` action saves the reading. Other free submissions use the capture situation to select word intake, a tutor exchange or clarification. A clarification waits in Tutor, where a text reply resumes the original capture. Capture and a direct answer can see the image, and the extracted wording can then accompany a word intake. [Capture composer](../../public/capture.js) · [Capture situation](../../src/tutor/situations/capture.ts) · [Tutor input](../../src/tutor/situations/ask.ts)

Home captures are classified and answered without a recent Tutor message window. A clarification reply carries the original submission and its clarification question. The exchange appears in Tutor and counts toward the last eight turns supplied on an ordinary Tutor ask.

[Word intake](../../src/tutor/situations/word-intake.ts) receives the learner’s dictionary senses alongside prior saves. The server checks both the chosen ID and an optional alternative against the exact spelling. The save keeps an optional `dictionary` record linking back to the intake and caches the reading and gloss for display if a release becomes unavailable. A bare repeat can reuse the choice and offer the other example without another tutor call. The [growth queue](reader.md#catalog-growth-and-learner-evidence) handles only proposed new meanings.

The browser tracks Home submissions by receipt ID, waiting for the actual word response when intake is pending. The [preview](../../public/tutor-previews.js) queues replies by turn ID. Opening a preview highlights that exchange even if another answer has arrived. The [exchange projection](../../src/tutor/exchanges.ts) returns `tutorParents` alongside History to identify learner turns that share an opening message. The browser uses this map to focus a question without changing the underlying conversation. [Follow up](../tutor-about.md) attaches it to the next message. An outstanding clarification retains its reply target after the new-question cue clears.

Chats and ordinary Tutor questions can stream provisional text. `src/server/application.ts` sends NDJSON `delta` records and a final `done` record with the committed state, or an error. The SDK can stream the reply field for both `ask` and `guidedAsk`. The Home capture and clarification HTTP responses use JSON. [HTTP handler](../../src/server/application.ts) · [Streaming client](../../public/chat-stream.js)

## Tutor situations

The [model call list](../../src/activity/model-calls.ts) names each call’s purpose, what each input serves, who reads each output and which tools are available. Update it alongside a request or schema change. Run `node --test src/activity/model-calls.test.ts` from the journal directory to [check both directions](../../src/activity/model-calls.test.ts) offline.

Each [situation](../../src/tutor/situations/index.ts) defines one tutor task. Its [validator](../../src/tutor/situations/core.ts) checks the result before the journal applies it. One SDK run can make several model calls around a tool invocation. A model can propose a change. The journal owns its transaction.

```mermaid
flowchart TD
    C["src/journal.ts · consult<br/>turn context and trigger"] --> B["Backend.tutor"]
    B -->|live| L["src/tutor/tutor.ts · tutorTurn / runSituation<br/>src/tutor/situations/index.ts · situationFor"]
    B -->|demo| D["src/practice/practice.ts · demoTutor"]
    L --> V["src/tutor/situations/index.ts · validateTurn"]
    D --> V
    V --> O["src/journal.ts<br/>apply validated reply, evidence or action"]
```

The [live runner](../../src/tutor/tutor.ts) uses the Agents SDK. Most situations default to `gpt-6.2-sol`. Vocabulary, correction and contrast lessons default to `gpt-6-luna` with high reasoning effort. Scripted demo results pass through the same situation validators. Chats use a separate conversation partner in `friendTurn`.

When a reading reference or margin question includes a recent reading’s opening paragraph, the recent list keeps just that title for the visit. The [writer trial](../../docs/evaluation/trials/2026-12-19-practice-encounters/README.md) illustrates how practice writers distinguish an encounter from teaching and exercise material.

During [practice preparation](../practice-curation.md), only the failed writer receives `preparationRetry`. The SDK can reject a structured answer before `validateTurn` runs. The [runner](../../src/tutor/tutor.ts) uses `invalidFinalOutput` to recover the JSON draft when readable. Refusals and failed requests stay final.

## Typed recall and the answer-evidence ledger

[Recall writers](../../src/tutor/situations/core.ts) give a short English meaning in `prompt` or put a blanked Mandarin sentence there and supply `hint` and `translation` separately. A typed comparison of multiple supplied forms requires the second format. The shared validator checks each answer separately for Mandarin on both sides of a semicolon or line break. Commas can belong to one phrase. The [synthetic trial](../../docs/evaluation/trials/2026-12-25-single-answer/README.md) compares the cues and correction lessons.

A word retry starts with a complete sentence and [blanks the target locally](../../src/tutor/situations/word-variant.ts). [Cue checks](../../src/tutor/situations/recall.ts) cover the English fields as well as the sentence. For spellings without a saved reading, including accepted forms, pinyin-pro supplies a local pronunciation check.

For a single character, the check requires a tone mark or number. “You” passes for 有, while “yǒu” and “you3” give away its reading. For longer answers the check also catches toneless readings such as “bei ren wei shi”. It allows a sequence of common English function words separated by spaces, so “I found you an unusually dark room” works for 幽暗. Writing “you’an” or “youan” still gives away the reading.

The browser keeps a disclosure open or closed with the draft. The pending submission and the final attempt keep `translationOpened` if reported, including when the learner closed it again. Absence means unknown. The flag stays out of model inputs. Both graders see the hint and sentence, plus the translation only when the learner saw it before submission. The completed card keeps all three fields for review. Older single strings and English-only cues still display as stored. Only the [comparison adapter](../../src/practice/practice-recall-shadow.ts) needs to split old bilingual prompts.

A typed recall starts with a local comparison against the reference and accepted forms after normalization. A likely typo can trigger one pause so the learner can edit or submit anyway. A match can be graded immediately. For an unlisted answer, the journal durably records the pending submission before it asks the feedback tutor whether the wording sounds natural and meets the visible cue. The model work runs outside the write transaction. [Answer handling](../../src/journal.ts) · [Typo pause](../../src/practice/recall-typo.ts) · [Feedback contract](../../src/tutor/situations/feedback.ts)

```mermaid
flowchart TD
    A["POST /api/action · answer<br/>src/journal.ts"] -->|listed match| G["Rule grade"]
    A -->|unlisted submission| P["practice_state.practice.pendingRecall"]
    P --> T["src/tutor/situations/feedback.ts<br/>grade and explain the unlisted answer"]
    G --> W["src/journal.ts · recordAttempt<br/>practice_attempts + events + judgments"]
    T -->|tutor verdict or rule fallback| W
    W -->|events and judgments| R["src/tools/answer-evidence-report.ts<br/>join on answer event ID"]
    W -->|eligible rule nonmatch| S["src/practice/practice-recall-shadow.ts<br/>activity_recall_shadows"]
    S --> R
```

A validated `valid_alternative` earns credit. An `ambiguous_cue` records both readings of the cue. Ambiguity alone leaves the grade incorrect. The journal records a miss when neither interpretation applies. If feedback is unavailable, the journal records an incorrect grade with source `rule_fallback`. The answer event and attempt preserve the submission, cue, reference and grade source. Linked judgments carry bounded target grades and, when applicable, evidence for an alternative, an ambiguous cue, or a retry decision. The decision to keep, release or replace a retry affects the next exercise. The original grade remains on record. [Grading and evidence writes](../../src/journal.ts) · [Answer-evidence report](../../src/tools/answer-evidence-report.ts)

For a small slip outside the [recall target](../../MODEL.md#typed-recall-and-choice), the tutor copies the submission unchanged into `valid_alternative.answer` and puts the brief fix in `reply`. Exact echo validation still applies. The [notice queue](../../src/storage/record.ts) excludes typed recall. If given exercise feedback directly, the [language notice](../../src/tutor/situations/notice.ts) treats a forgiven typing slip as insufficient evidence for a need, flawed use or confusion. The [synthetic comparison](../../docs/evaluation/trials/2026-12-19-recall-slips/README.md) exercises both prompts.

On restart, the journal resumes grading an unfinished submission by its answer ID. `npm run journal:answer-evidence` joins answer events with their judgments and any live shadow decisions for submitted rule nonmatches. The binary and four-way shadow calls run after grading and are available for comparison in Model activity. Interrupted shadow calls remain marked as such. Only the foreground grading path sets the learner’s grade. [Shadow policies](../../src/reading/decision-policy.ts) · [Shadow calls](../../src/practice/practice-recall-shadow.ts) · [Reading the report](../../RUNBOOK.md#inspect-typed-recall-evidence)

## Delivering an action the tutor agreed to

An ordinary [ask](../../src/tutor/situations/ask.ts) uses `ask-v8`. It can return a reply and one save or practice request. For “Give me something on 级别 vs 档次”, it names the subject, the learner’s aim and the two expressions. The reply acknowledges later practice. While open writing is paused, a request to compose an original response gets an explanation and a suggested focused exercise with no action. There is no card in this schema. An explanation alone has no action.

For “Is there already one?”, the [runner](../../src/tutor/tutor.ts) offers `lookup_practice` alongside journal recall. Only the tool reads waiting cues (including older pending cards and ready curated openings), remaining session cues and requests still awaiting preparation. Its result distinguishes those states without sending grades or reference answers. See the [synthetic trial](../../docs/evaluation/trials/2026-12-19-practice-requests/README.md).

When a direct Tutor reply agrees to stash a word, save a note or record a practice request, the journal saves that promise before attempting the effect. The journal commits the dialogue, the `ask` event, the action fingerprint in `receipts` and the validated decision in `tutor_action_confirmations` together. The confirmation row shares the receipt's ID. “Pending” here means the journal owes delivery of its own decision. [Action schema](../../src/tutor/situations/core.ts) · [Delivery implementation](../../src/journal.ts)

```mermaid
sequenceDiagram
    participant H as POST /api/action (tutor)
    participant J as src/journal.ts
    participant DB as SQLite
    H->>J: Direct tutor turn
    J->>DB: Commit dialogue, receipts and events<br/>with pending tutor_action_confirmations
    J->>J: deliverTutorAction reads stored decision
    alt Effect commits
        J->>DB: Apply effect and set confirmed_at<br/>in one transaction
    else Delivery fails or process stops
        DB-->>J: Pending row survives
        J->>J: tutorActions worker retries deliverTutorAction
    end
```

The diagram shows local storage. The first delivery attempt runs immediately. If it fails, the worker scans pending rows, including on the next open, and reuses the stored request and decision. Receipt fingerprints guard replays. Setting `confirmed_at` in the effect's transaction prevents a retry from repeating a committed write. This ledger belongs to ordinary direct Tutor turns. An unguided Home question or margin question can also use `ask`, then apply its effect in the originating transaction. A [practice request](../../src/practice/practice-requests.ts) shares the learner event ID and retains its source, including the discussion at the time of a margin question. Confirmation means the request was recorded. [Practice preparation](practice.md) follows in the background. [Recovery and replay cases](../../src/tutor/tutor-delivery.test.ts)

## From ChatGPT to an External tutor note

ChatGPT can save requested points and keep noticing new ones throughout a conversation. Many replies need no proactive save. Usually one is enough, but several distinct points can merit saves in the same reply. There’s no thread-wide limit. The learner’s language curiosity, slips and gaps count, even without a request or feedback. Vocabulary ChatGPT introduces alone does not. ChatGPT decides when to call `save_learning_moment`. The adapter has no chat history or per-chat counter.

Each call carries a title, an exact learner excerpt, `learningPoint`, relevant forms, save intent and any feedback already given. The adapter accepts the cached `difficulty` spelling too and always sends `difficulty` to the Journal for compatibility with existing deployments, events and practice readers. [OpenAI documents](https://developers.openai.com/plugins/reference) an anonymized conversation identifier in tool call `_meta["openai/session"]`. The adapter ignores that metadata. The configured tunnel runs a local stdio adapter. That adapter validates the fields, supplies a fresh request UUID and sends them either to the local journal over direct loopback or to the [hosted Journal](../../hosted/RUNBOOK.md#connect-chatgpt-from-the-mini) over HTTPS with a connection token. It refuses redirects. After the journal confirms the ID, the adapter returns the save receipt for ChatGPT to display. At that point the note is durable and its review may still be pending. [Tunnel launcher](../../src/server/start-tutor-tunnel.zsh) · [MCP adapter](../../src/tutor/tutor-mcp.ts) · [Capture payload](../../src/tutor/external-learning-moment.ts)

```mermaid
flowchart TD
    G["ChatGPT · save_learning_moment"] --> T["src/server/start-tutor-tunnel.zsh<br/>tunnel-client → src/tutor/tutor-mcp.ts (stdio)"]
    T -->|Direct loopback| H["src/server/application.ts<br/>POST /api/tutor-mcp/moments"]
    T -->|HTTPS| S["hosted/web.ts · verify connection"]
    S --> Q["Durable request for one learner"]
    Q -->|Worker| H
    H --> N["src/journal.ts · externalLearningMoment<br/>journal.body.saved + events + receipts"]
    N --> W["src/journal.ts · triageExternalNotes<br/>src/tutor/situations/external-triage.ts"]
    W --> R["src/tutor/external-triage.ts · routeExternalMoment<br/>words, corrections or open-writing material"]
```

The note in History is labelled **External tutor · ChatGPT** and shares its ID with the capture event. Within ten minutes, a request with matching forms and matching or closely matching learner wording receives a receipt for its request ID without duplicating the note. Review sees only the quote, forms, learning point and any feedback. A register question can go to word intake. A cultural association can stay a note. An unremarked slip still needs exact evidence in the learner’s own Mandarin and a clear intended meaning. The triage worker reads the original event, checks that the same review is still pending, and commits its judgment and routes. Two chats about the same point can supply different sets of forms and produce separate notes. The adapter stores no ChatGPT conversation ID. One note can send a lexical question to word intake and admission, an attributed learner slip to a correction lesson and later recall, or broader material to the comparison pool as evidence. Only when [open writing is enabled](../../MODEL.md#recognition-and-open-writing) can that material alone supply an exercise. It can also stay a note with no practice work. Pending reviews resume on startup. A failed review leaves the capture intact and exposes **Retry note review** on the note. [Route application](../../src/tutor/external-triage.ts) · [Note UI](../../public/home-history.js) · [MCP runbook](../../RUNBOOK.md#bring-a-learning-moment-from-chatgpt)
