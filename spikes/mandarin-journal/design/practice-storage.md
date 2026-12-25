# Carving the journal by surface

A practice answer and a reading bookmark can both commit while a card is being graded. Each checks the revision of the state it changes. The journal uses one SQLite database in WAL mode, so an action that touches two surfaces can still commit them together.

![Two revisions in one SQLite database, showing table ownership and the two API revision keys.](practice-storage-model.svg)

## The practice slice

The singleton `practice_state` row owns the session and cards, the queue of older prepared exercises and parked cards, daily time credits and the current notice. Its revision covers deck changes, the queue, notice and attempt history. Each attempt has a stable submission ID, a position that preserves chronological order, and a JSON body containing its card, answer and feedback. Answering adds one attempt. Finishing a hook or flagging an exercise can update that attempt in place. Only changed session-row fields get written.

Clock checkpoints update `session.spent` and `practice_time` together without advancing the revision. An answer can commit from an earlier snapshot and retains the latest saved total. Polls can still return 304 until something else changes. New credits store a session ID, UTC start (`at`) and duration (`seconds`). Earlier credits keep their completion instant and original value.

On first open, a single transaction upgrades the old state, inserts the practice row and ordered attempts, and removes their fields from the journal body. The presence of the practice row marks a completed migration. New journals start with both singleton rows.

A journal last saved in **Past mistakes** opens in Daily mix. Saved attempts,
daily time credits, serving history and activity retain their original records.

![Practice action and worker flow from a snapshot and optional context to an atomic write of practice, evidence and any tutor observation.](practice-storage-flow.svg)

Practice actions and workers fetch the journal fields they need, such as saved material for a hint. They can grade or prepare a card outside the write transaction. At commit, a stale exercise or mismatched practice revision still causes a conflict. A reading bookmark can advance the journal revision independently.

Some features span both owners. Feedback that yields a tutor observation appends it to the current tutor conversation in the same transaction as the attempt update. Changing the learner’s time zone updates settings and invalidates practice’s daily progress view. Admission decisions and changes to target readings also invalidate practice. Non-practice actions that clear the current notice or change the eligible deck also commit those practice changes with the action.

## Prepared openings and their history

The [curation worker](../curation-worker.ts) owns a separate pool of unassigned plans in `curation_preparations`. The [immutable comparison history](practice-curation.md#following-a-decision-back-from-practice) retains every pass, member assessment and decision. These tables share the journal’s SQLite database. Unassigned plans stay outside the practice revision and browser state.

[`practice_requests`](../practice-requests.ts) links each request to one learner event and its original context. Publication sets its decision once, in the same transaction as the preparation. The preparation owns retry and serving state. An unbound request awaits comparison, a selected one awaits writing and a ready one awaits assignment. Shown and failed decisions keep their link so the original request cannot enter another pass. A terminal failure appends a named activity entry and advances the journal revision in the same transaction.

1. The journal’s `curation_worker` row has separate claims for tutor work and scheduled reviews. Each claim uses a process ID and owner token to distinguish active work from an abandoned claim, including multiple handles in one process. A short write transaction takes the claim. A long model call keeps it without holding a SQLite lock or blocking the other kind of work.
2. The worker counts valid prepared openings and pending selections locally. It [derives eligibility](../curation-eligibility.ts) from the event log, judgments, saved attempts (including refresh self-reports), plan members, assignments and display receipts. The private snapshot records each reason. Only open candidates and requests enter the comparison. Publication checks remaining space, eligibility and source validity again while appending decisions. A failed comparison leaves valid plans intact.
3. Preparation runs outside the write transaction. Commit requires an active selection, valid sources and a card that passes content checks. A withdrawal or relevant flag retires affected plans. A temporary hold leaves the card ready. For a tutor pick, `detail` records the hold and `at` dates its start until a check finds the card available or retires it after seven local days. `retired_in` links a retirement to the run that reports it.
4. Serving rechecks the selection, marks it assigned and writes `curation_servings` alongside the session change. Browser confirmation goes to `practice_presentations` separately. A teaching receipt in `teaching_events` can link back to the originating revision even after the session ends.

If an assignment disappears from the deck without a display or learner action, the next pass records its retirement and releases any unanswered request. A displayed card remains practice even after its preparation is retired. The same replay runs on SQLite and on a PostgreSQL learner’s working set, including after import.

On upgrade, validated cards keep their decisions and IDs. Legacy `reserve` becomes `ready`. Unwritten discretionary selections from the earlier ranking become deferred unless a retry is pending. The current card, explicit requests, work owed on opened sequences and comparison history survive.

## Reading a surface

`GET /api/practice?revision=P` reconciles the active deck, including a waking-day rollover or a retired card, before comparing its practice revision with `P`. An equal revision returns 304. A changed revision returns the compact card, relevant attempts and their tutor observations. A bookmark in another tab leaves that comparison unchanged.

Answer, Reveal, Next, Skip exercise, Skip for today, contrast and refresh choices, removal and Undo, Flag and Wrap up return the same compact view. It includes the current card’s feedback and the relevant attempts, including the one being answered, revealed, refreshed or flagged. The browser merges by practice revision and updates an open [linked answer](architecture/practice.md#opening-a-saved-answer) by attempt ID. New observations also appear in the Tutor column.

If a compact action takes ten seconds, the browser stops waiting and offers Retry. Answer is exempt because grading can wait on a model. Retry sends the original action ID. If the action already committed, the server recognizes its receipt and returns the current practice view without applying the action again.

`GET /api/state` assembles the journal body, session state, pending cards and ordered attempts into the existing full view. The full response lists legacy pending cards. The tutor’s on-demand lookup also sees ready curated cards and open requests. The response exposes the original practice and attempt shapes, a separate `practiceRevision`, and a full `revision` equal to the sum of the two monotonic revisions. The browser polls with `practiceRevision` and refreshes the full state when leaving Practice so it can pick up another tab’s edits.

The Daily mix summary includes a read-only availability status. Pool changes
leave the deck revision alone. While a refill is starting or running, Home
and the summary read `GET /api/practice` without a revision until the
worker finishes or an exercise becomes available. Reading the summary
leaves the exercise unassigned.

## Proposed next slices

1. **Talk.** Give threads and turns their own tables and revision. Appending one turn should write one row. Keep the active thread and reflection anchors addressable by their existing IDs.
2. **Reading.** Store documents, positions and annotations by document ID. A bookmark should update a position row, with the reading revision covering the visible change.
3. **Remaining surfaces and routes.** Separate the tutor sidebar, scrapbook/board/saved, and settings according to the actions that change them. Give each surface a compact read keyed to the revisions that affect its response. Keep full-state assembly available while the client moves to those routes.

For each carve, move existing data and initialize the slice revision in one transaction. Read context from the owning slice. Commit a multi-surface edit under one SQLite transaction and advance each affected revision. Validate a surface’s conditional read against the same snapshot that supplies its response.

Admission and practice eligibility derive from learning evidence. A cache would need to track events, judgments, relevant target writes, the learner’s zone, due dates and lookup-ledger changes. The journal’s existing `readingEvidence` aggregate invalidates when the lookup directory changes.
