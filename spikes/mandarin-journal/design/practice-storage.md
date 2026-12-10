# Carving the journal by surface

A practice answer and a reading bookmark can both commit while a card is being graded. Each checks the revision of the state it changes. The journal uses one SQLite database in WAL mode, so an action that touches two surfaces can still commit them together.

![Two revisions in one SQLite database, showing table ownership and the two API revision keys.](practice-storage-model.svg)

## The practice slice

The singleton `practice_state` row owns the session and cards, the prepared queue, daily time credits and the current notice. Its revision covers these fields and the attempt history. Each attempt has a stable submission ID, a position that preserves chronological order, and a JSON body containing its card, answer and feedback. Answering adds one attempt. Finishing a hook or flagging an exercise can update that attempt in place. Only changed session-row fields get written.

On first open, a single transaction upgrades the old state, inserts the practice row and ordered attempts, and removes their fields from the journal body. The presence of the practice row marks a completed migration. New journals start with both singleton rows.

![Practice action and worker flow from a snapshot and optional context to an atomic write of practice, evidence and any tutor observation.](practice-storage-flow.svg)

Practice actions and workers fetch the journal fields they need, such as saved material for a hint. They can grade or prepare a card outside the write transaction. At commit, a stale exercise or mismatched practice revision still causes a conflict. A reading bookmark can advance the journal revision independently.

Some features span both owners. Feedback that yields a tutor observation appends it to the current tutor conversation in the same transaction as the attempt update. Conversely, a tutor reply that queues an exercise writes the reply to the journal and the prepared card to practice together. Changing the learner’s time zone updates settings and invalidates practice’s daily progress view. Admission decisions and changes to target readings also invalidate practice. Language notices can change which historical misses are eligible for review. Non-practice actions that clear the current notice or change the eligible deck also commit those practice changes with the action.

## Reading a surface

`GET /api/practice?revision=P` reconciles the active deck, including a waking-day rollover or a retired card, before comparing its practice revision with `P`. An equal revision returns 304. A changed revision returns the compact card, relevant attempts and their tutor observations. A bookmark in another tab leaves that comparison unchanged.

`GET /api/state` assembles the journal body, session state, prepared queue and ordered attempts into the existing full view. The full response lists pending cards using the same title and prompt summaries that identify queued work for the tutor. The response exposes the original practice and attempt shapes, a separate `practiceRevision`, and a full `revision` equal to the sum of the two monotonic revisions. The browser polls with `practiceRevision` and refreshes the full state when leaving Practice so it can pick up another tab’s edits.

## Proposed next slices

1. **Talk.** Give threads and turns their own tables and revision. Appending one turn should write one row. Keep the active thread and reflection anchors addressable by their existing IDs.
2. **Reading.** Store documents, positions and annotations by document ID. A bookmark should update a position row, with the reading revision covering the visible change.
3. **Remaining surfaces and routes.** Separate the tutor sidebar, scrapbook/board/saved/media, and settings according to the actions that change them. Give each surface a compact read keyed to the revisions that affect its response. Keep full-state assembly available while the client moves to those routes.

For each carve, move existing data and initialize the slice revision in one transaction. Read context from the owning slice. Commit a multi-surface edit under one SQLite transaction and advance each affected revision. Validate a surface’s conditional read against the same snapshot that supplies its response.

Admission and priority are derived from learning evidence. A later cache could reuse their evidence-derived inputs across requests, keyed by a record revision advanced with event, judgment and relevant target writes. Time-sensitive ranking also needs the learner’s zone and the next due or day boundary. Lookup-derived inputs need the reader ledger’s own change signal. The remaining direct `lookupEncounters` scans in admission, candidate selection and background review can use the journal’s existing `readingEvidence` aggregate, which invalidates when the lookup directory changes. These are follow-ups to the storage carve.
