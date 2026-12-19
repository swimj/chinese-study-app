# Conversations, tutor decisions and their effects

The same sentence can become a Talk turn, a question for the journal tutor, or material for practice. The entry point determines who answers, where the exchange is saved and which later actions it can cause. [Architecture overview](../../ARCHITECTURE.md)

## Home, Talk and the tutor

**New chat** opens a Talk thread in the bottom bar. **Tutor** opens the journal-wide tutor conversation. **Stash anything** on Home accepts words, lines, photos, questions and free input. All three send actions to the journal. The Talk partner and journal tutor each have their own message history in `journal.body`. [Browser action dispatch](../../public/app.js) · [Journal action handlers](../../journal.ts)

```mermaid
flowchart TD
    Q["public/chat-rail.js · New chat<br/>POST /api/action · newThread"] --> T["journal.body.threads"]
    K["Talk or quick chat<br/>POST /api/action · chat"] --> F["tutor.ts · friendTurn"] --> T
    T -->|reflect on new turns| O["journal.ts · reflect<br/>observation in journal.body.tutor"]
```

A quick thread has a `quickChatAt` timestamp. Its first message gives it a title. Quick sends name the thread and expected last turn, leaving the full Talk room's active thread in place. The bar fetches history with `GET /api/threads/:id`. **Open in Talk** selects that same conversation, where the learner can look up text, annotate it or reflect on it. Reflection gives the tutor a stretch of turns and returns an observation with links to the thread. Closing a chat window leaves the turns in SQLite. Drafts and panel state belong to the browser tab. The Talk partner receives the selected thread’s topic and recent turns. Tutor can use the current room or a referenced reading, reflection or attempt. Opening a quick chat leaves that room context in place. [Quick-chat controls](../../public/chat-rail.js) · [Talk and reflection](../../journal.ts)

```mermaid
flowchart TD
    H["public/capture.js<br/>POST /api/action · capture"] -->|guided or free| C["journal.ts · handleHomeCapture"]
    H -->|free input with a bare URL| I["Reading importer"]
    H -->|Just keep it| S["Scrapbook note"]
    C -->|word| W["word-intake.ts<br/>journal.body.wordIntakes"]
    C -->|ask or clarify| U["journal.body.tutor<br/>global Tutor conversation"]
    W -->|progress and reply| U
    A["Tutor · POST /api/action · tutor"] --> U
```

Home uploads images via `POST /api/attachments`. For a line or photo, **Tutor options** calls the [guide](../../capture-guide.ts) at `POST /api/capture-guide`. This can suggest actions without submitting the capture. **Just keep it** writes a note and capture event with the same ID and any selected region. An explicit word save starts or reuses intake. A direct question or guided line goes to `ask`. A guided photo first goes through the capture situation for image evidence. Guided answers cannot request further effects.

Free input hands a bare web URL to the reading importer. The later `importReading` action saves the reading. Other free submissions use the capture situation to select word intake, a tutor exchange or clarification. A clarification waits in Tutor, where the response resumes the original capture. Capture and a direct answer can see the image, and the extracted wording can then accompany a word intake. [Capture composer](../../public/capture.js) · [Capture situation](../../situations/capture.ts) · [Tutor input](../../situations/ask.ts)

Home captures are classified and answered without a recent Tutor message window. A clarification reply carries the original submission and its clarification question. The exchange appears in Tutor and counts toward the last eight turns supplied on an ordinary Tutor ask. The tutor can search past exchanges with `recall`.

The browser tracks Home submissions by receipt ID, waiting for the actual word response when intake is pending. The [preview](../../public/tutor-previews.js) queues replies by turn ID. Opening a preview selects that turn even if another answer has arrived. An outstanding clarification retains its reply target after the new-question cue clears.

Talk, quick chats and ordinary Tutor questions can stream provisional text. `server.ts` sends NDJSON `delta` records and a final `done` record with the committed state, or an error. Home capture and clarification replies use JSON. [HTTP handler](../../server.ts) · [Streaming client](../../public/chat-stream.js)

## Tutor situations

Each situation defines the input, instructions, tools and output schema for one tutor task. Its validator checks the result before the journal applies it. One SDK run can make several model calls around a tool invocation. For example, `ask` can return a reply and a requested action, `teach` returns lesson beats, and `admit` returns a decision per candidate form. A model can propose a change. The journal owns its transaction. [Situation registry](../../situations/index.ts) · [Shared contract](../../situations/core.ts)

```mermaid
flowchart TD
    C["journal.ts · consult<br/>turn context and trigger"] --> B["Backend.tutor"]
    B -->|live| L["tutor.ts · tutorTurn / runSituation<br/>situations/index.ts · situationFor"]
    B -->|demo| D["practice.ts · demoTutor"]
    L --> V["situations/index.ts · validateTurn"]
    D --> V
    V --> O["journal.ts<br/>apply validated reply, evidence or action"]
```

The live path uses the Agents SDK. An ordinary `ask` turn can retrieve journal context with the `recall` tool. A background situation such as external-note triage receives a narrower input and its own tool policy. Most situations default to `gpt-6.2-sol`. Teaching and correction lessons default to `gpt-6-luna` with high reasoning effort. Scripted demo results pass through the same situation validators. Talk uses a separate conversation partner in `friendTurn`. [Runner, models and tools](../../tutor.ts) · [Teaching](../../situations/teach.ts) · [Triage](../../situations/external-triage.ts)

Practice generation, feedback, follow-up writing, reveal and word intake have no journal search, recent conversation window or Talk topic. Practice writers get the encounter separately from the target, focus, earlier teaching, expressions to compare and sentences to avoid. The [writer trial](../../../../docs/evaluation/trials/2026-12-19-practice-encounters/README.md) shows which fields each writer uses. Feedback gets the card and attempt. Reveal gets the card. [Word intake](../../situations/word-intake.ts) gets one submission with its context, clarification exchanges and matching local words.

## Typed recall and the answer-evidence ledger

[Recall writers](../../situations/core.ts) put the blanked Mandarin sentence in `prompt` and supply `hint` and `translation` separately. A word retry starts with a complete sentence and [blanks the target locally](../../situations/word-variant.ts). [Cue checks](../../situations/recall.ts) cover the English fields as well as the sentence. For spellings without a saved reading, including accepted forms, pinyin-pro supplies a local pronunciation check.

For a single character, the check requires a tone mark or number. “You” passes for 有, while “yǒu” and “you3” give away its reading. For longer answers the check also catches toneless readings such as “bei ren wei shi”. It allows a sequence of common English function words separated by spaces, so “I found you an unusually dark room” works for 幽暗. Writing “you’an” or “youan” still gives away the reading.

The browser keeps a disclosure open or closed with the draft. The pending submission and the final attempt keep `translationOpened` if reported, including when the learner closed it again. Absence means unknown. The flag stays out of model inputs. Both graders see the hint and sentence, plus the translation only when the learner saw it before submission. The completed card keeps all three fields for review. Older single strings and English-only cues still display as stored. Only the [comparison adapter](../../practice-recall-shadow.ts) needs to split old bilingual prompts.

A typed recall starts with a local comparison against the reference and accepted forms after normalization. A likely typo can trigger one pause so the learner can edit or submit anyway. A match can be graded immediately. For an unlisted answer, the journal durably records the pending submission before it asks the feedback tutor whether it fits the cue and demonstrates the intended target. The model work runs outside the write transaction. [Answer handling](../../journal.ts) · [Typo pause](../../recall-typo.ts) · [Feedback contract](../../situations/feedback.ts)

```mermaid
flowchart TD
    A["POST /api/action · answer<br/>journal.ts"] -->|listed match| G["Rule grade"]
    A -->|unlisted submission| P["practice_state.practice.pendingRecall"]
    P --> T["situations/feedback.ts<br/>grade and explain the unlisted answer"]
    G --> W["journal.ts · recordAttempt<br/>practice_attempts + events + judgments"]
    T -->|tutor verdict or rule fallback| W
    W -->|events and judgments| R["answer-evidence-report.ts<br/>join on answer event ID"]
    W -->|eligible rule nonmatch| S["practice-recall-shadow.ts<br/>activity_recall_shadows"]
    S --> R
```

A validated `valid_alternative` earns credit. An `ambiguous_cue` records both readings of the cue. Ambiguity alone leaves the grade incorrect. The journal records a miss when neither interpretation applies. If feedback is unavailable, the journal records an incorrect grade with source `rule_fallback`. The answer event and attempt preserve the submission, cue, reference and grade source. Linked judgments carry bounded target grades and, when applicable, evidence for an alternative, an ambiguous cue, or a retry decision. The decision to keep, release or replace a retry affects the next exercise. The original grade remains on record. [Grading and evidence writes](../../journal.ts) · [Answer-evidence report](../../answer-evidence-report.ts)

On restart, the journal resumes grading an unfinished submission by its answer ID. `npm run journal:answer-evidence` joins answer events with their judgments and any live shadow decisions for submitted rule nonmatches. The binary and four-way shadow calls run after grading and are available for comparison in Model activity. Interrupted shadow calls remain marked as such. Only the foreground grading path sets the learner’s grade. [Shadow policies](../../decision-policy.ts) · [Shadow calls](../../practice-recall-shadow.ts) · [Reading the report](../../RUNBOOK.md#inspect-typed-recall-evidence)

### Writing a follow-up after feedback

[Feedback](../../situations/feedback.ts) judges the submitted wording, explains it and may name an expression from the reply or quote a point to repair, with a reason. Only the [writer](../../situations/follow-up.ts) receives recent prompts alongside that request, the card, the submission and the reply. It writes one recall or revision. Neither call has search tools. See the [comparison and writer probes](../../../../docs/evaluation/trials/2026-12-19-feedback-split/README.md).

The answer transaction saves the private request in `practice_attempts.body.pendingFollowUp` and keeps the ordinary retry available unless released. The client can continue immediately. While the result stays open, `followUpPending` lets it poll for changes to Skip and removal controls. The word variant worker gives the writer first chance to supply this miss’s variant.

The journal resumes outstanding requests on open. A call interrupted before commit can run again. Only the transaction consuming the request may install a card. It checks the session, original attempt, flags, withdrawals, skips, recent cues and any retry already shown. The [scheduler](practice.md#following-through-on-open-work) counts the gap from the original card. The writer never changes the submitted grade, reply or observation.

In Model activity, follow **Write practice follow-up** from the answer. The `follow-up-v1` judgment records the request and whether the exercise was reserved, shared with existing work, rejected, discarded or failed. A reservation adds a `callback` event referring to the answer ID. A pending contrast holds its retry judgment until settlement so the answer report groups it at the original feedback time and records `effectiveChoice: keep` if replacement failed.

## Delivering an action the tutor agreed to

When a direct Tutor reply agrees to stash a word, save a note or queue an exercise, the journal saves that promise before attempting the effect. The journal commits the dialogue, the `ask` event, the action fingerprint in `receipts` and the validated decision in `tutor_action_confirmations` together. The confirmation row shares the receipt's ID. “Pending” here means the journal owes delivery of its own decision. [Action schema](../../situations/core.ts) · [Delivery implementation](../../journal.ts)

```mermaid
sequenceDiagram
    participant H as POST /api/action (tutor)
    participant J as journal.ts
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

The first delivery attempt runs immediately. If it fails, the worker scans pending rows, including on the next open, and reuses the stored request and decision. Receipt fingerprints guard replays. Setting `confirmed_at` in the effect's transaction prevents a retry from repeating a committed write. This ledger belongs to ordinary direct Tutor turns. A Home capture or margin question can also use `ask`, then apply its effect in the originating transaction. [Recovery and replay cases](../../tutor-delivery.test.ts)

## From ChatGPT to an External tutor note

ChatGPT can call the single MCP tool `save_learning_moment` with a title, the learner's quote, difficulty, relevant forms, save intent and any feedback already given. The configured tunnel runs a local stdio adapter. That adapter validates the fields, supplies a fresh request UUID and sends them to the journal's loopback HTTP route. After the journal confirms the ID, the adapter returns the save receipt for ChatGPT to display. At that point the note is durable and its review may still be pending. [Tunnel launcher](../../start-tutor-tunnel.zsh) · [MCP adapter](../../tutor-mcp.ts) · [Capture payload](../../external-learning-moment.ts)

```mermaid
flowchart TD
    G["ChatGPT · save_learning_moment"] --> T["start-tutor-tunnel.zsh<br/>tunnel-client → tutor-mcp.ts (stdio)"]
    T --> H["server.ts<br/>POST /api/tutor-mcp/moments"]
    H --> N["journal.ts · externalLearningMoment<br/>journal.body.saved + events + receipts"]
    N --> W["journal.ts · triageExternalNotes<br/>situations/external-triage.ts"]
    W --> R["external-triage.ts · routeExternalMoment<br/>words, corrections or open-writing material"]
```

The scrapbook note is labelled **External tutor · ChatGPT** and shares its ID with the capture event. Within ten minutes, a request with matching forms and matching or closely matching learner wording receives a receipt for its request ID without duplicating the note. The triage worker reads the original event, checks that the same review is still pending, and commits its judgment and routes. One note can send a lexical question to word intake and admission, an attributed learner slip to a correction lesson and later recall, or broader material to open writing. It can also stay a note with no practice work. Pending reviews resume on startup. A failed review leaves the capture intact and exposes **Retry note review** on the note. [Route application](../../external-triage.ts) · [Note UI](../../public/scrapbook.js) · [MCP runbook](../../RUNBOOK.md#bring-a-learning-moment-from-chatgpt)
