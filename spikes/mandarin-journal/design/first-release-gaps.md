# Mandarin Journal gaps for the invited pilot

**Historical audit of the local app before hosting.** The findings and proposed sequence below describe that baseline. See the [hosted service design](hosted-service.md) for current identity, isolation and deployment boundaries. Offline tests show that an unavailable grader can record a miss and failed preparation can look like exhaustion.

At `84fb4d7c`, **partial** means a working path leaves a gap and **missing** means the central guarantee is absent. S, M and L indicate small, medium and large next steps. Paths start in [the journal](../) or at the repository root for leading `/`.

## Hosted checks

### 1. Serving — Partial

[server.ts](../server.ts) serves UI and AI on loopback. [tailnet-access.ts](../tailnet-access.ts) `journalRequestOrigins` checks hosts and origins without identifying learners. [The Fly image](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/deploy/fly/Dockerfile) packages React/Express on Node 22. [/.dockerignore](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/.dockerignore) excludes `spikes`. [The journal](../package.json) needs Node ≥24.13, its own dependencies, imports from `/src/lib` and `/scripts/lib`, and [installed v1 assets](../language-assets/README.md#fetch-and-verify-a-release). [reader-language-release.ts](../reader-language-release.ts) `openLanguageRelease` verifies lineage and hashes before opening read-only lexicon and catalog databases.

- Reuse [/scripts/lib/hosted-clerk-invite.ts](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/scripts/lib/hosted-clerk-invite.ts) `inviteHostedLearner` and [/src/auth/ClerkAuthenticationBoundary.tsx](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/src/auth/ClerkAuthenticationBoundary.tsx) for invitations, sign-in, sign-out and switching.
- [/server/index.ts](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/index.ts) `createApp` mounts [createClerkRequestAuthentication](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/authentication.ts). Enforce restricted enrollment. The allowlist is optional and [/server/db/identity.ts](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/db/identity.ts) `resolveOrBootstrapExternalLearner` can create accounts. `assertLearnerExists` rejects learners disabled through [/server/db/hosted-operations.ts](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/db/hosted-operations.ts) `setHostedLearnerDisabled`.
- [public/index.html](../public/index.html), [public/app.js](../public/app.js) `readUi`, `persist` and [public/annotations.js](../public/annotations.js) `createAnnotations` use fixed session-storage keys. B could inherit A’s drafts, attachment IDs and pending actions.

**Next · M** — Package only required files and boot with pinned v1 behind this gate. Scope storage before first render. On switch or sign-out clear old state, cancel sends and ignore late replies.

### 2. Isolation — Missing

[storage.ts](../storage.ts) `resolveStorage` selects one profile or database override. [server.ts](../server.ts) wires one runtime. On a disposable server, unauthenticated GETs returned both a saved item and its JPEG.

| Keep private per learner | Where it lives |
| --- | --- |
| Routes and links | [server.ts](../server.ts) `createServer` shares state, display receipts, attempts, threads, readings, streams, lookup flags, image roots and operator traces. [capture-guide.ts](../capture-guide.ts) `guideCapture` reads by path. Check every reference within the store. Restrict activity and dictionary views. Exclude dev notes, extension and loopback intake routes. |
| State and model context | [journal.ts](../journal.ts) `openJournal` pairs a path with the connection from [activity.ts](../activity.ts) `createActivity`. Isolate its queue, paused recall, grading calls and the single preview in [import-validation.ts](../import-validation.ts) `createImportReviewer`. [tutor.ts](../tutor.ts) `agentFor` caches configuration. [journal.ts](../journal.ts) `context` feeds private history to `runSituation`. Scope tools and traces too. |
| Preparation | [journal.ts](../journal.ts) `worker` handles triage, words, notices, practice, variants, reveals, feedback recovery and tutor delivery. Shadow grading runs separately. [curation-worker.ts](../curation-worker.ts) `curationWorker` has a timer, singleton SQL lease, prepared pool and process-wide `inFlight` owner set. [curation-pool.ts](../curation-pool.ts) `lookupReader` caches by connection. |
| Reader | [reader-workflow.ts](../reader-workflow.ts) `readerWorkflow` binds ledger and source. [reader-lookup-service.ts](../reader-lookup-service.ts) `createLookupService`, [lookup-encounters.ts](../lookup-encounters.ts) `readingEvidence` and the learned catalog cache private results. [reader-growth-queue.ts](../reader-growth-queue.ts) `startReaderGrowth` replays decisions with retry timers and no stop handle. |
| Browser | Reset [public/app.js](../public/app.js) previews and `setFullState` revision tracking, [public/reading.js](../public/reading.js) `queuePosition` writes and any [public/dev-notes-queue.js](../public/dev-notes-queue.js) `devNoteQueue` IndexedDB outbox. |

**Next · L** — Scope each transaction to the verified learner, including file access. Bind jobs to owners, recheck enablement before dispatch and commit, and drain before closing.

### 3. Recovery — Partial

[storage.ts](../storage.ts) `snapshot` and `copyDatabase` include committed WAL changes in SQLite alone. Hosted [/server/backups/source.ts](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/backups/source.ts) `startConfiguredBackupSource` and [/deploy/fly/litestream.yml](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/deploy/fly/litestream.yml) cover the hosted database. There is no automatic common recovery point. Extend the [manual stopped copy](../RUNBOOK.md#select-install-or-roll-back-a-language-release) to cover the following.

- All SQLite tables including readings, practice, receipts, jobs, evidence and traces. Retain matching WAL/SHM if present for a raw copy.
- `<db>.attachments/` JPEGs ([attachments.ts](../attachments.ts) `saveJpeg`), `<db>.lookups/` decisions and flags ([reader-ledger.ts](../reader-ledger.ts) `readerLedger`), `<db>.catalog.json` learned senses and growth receipts ([reader-catalog.ts](../reader-catalog.ts) `openReaderCatalog`). Its `.bak` is the previous version. Include `<db>.dev-notes/` screenshots if enabled.
- Hosted identity mapping and controls, compatible build, exact language release, manifests, ID maps and transitions. Browser drafts and external image bytes fall outside server recovery.

**Next · M** — Stop writers and workers, checksum one set off-host and restore offline. Verify ownership, links, images, flags, learned senses and pending jobs.

### 4. Storage route — Partial

[journal.ts](../journal.ts) `openJournal` and [practice-storage.ts](../practice-storage.ts) `initializePractice` use singleton JSON rows, global receipts and ordered attempts. [record.ts](../record.ts) `createRecordTables` makes spelling unique. A temporary read-only copy of a standalone backup confirmed both singleton IDs and no learner keys on these tables.

| Route | Pilot trade-off |
| --- | --- |
| Private database and adjacent files per learner | Preserves keys, joins and workers. Independent restore, but migrations and backups must reach every store. |
| Learner-scoped rows in one database | One migration and SQLite snapshot. Rekey references, uniqueness, queries, receipts, leases and caches. Files still need partitioning and coordinated backup. Selective restore is harder. |

[hosted-export.cjs](../hosted-export.cjs) reads hosted `learner_words`, `lexical_words` and schedules read-only from `/data/app.db` for one selected learner. `count` summarizes legacy and adaptive production attempts. [hosted-import.ts](../hosted-import.ts) `importHosted` upserts eligible targets. This one-way seed records the learner as metadata without verifying destination ownership.

**Next · S** — Check import ownership with two synthetic learners using identical forms and request IDs.

**Selected route** — Use [learner-scoped PostgreSQL rows](hosted-service.md#what-travels-with-a-learner) and a shared read-only language release.

### 5. Provider outage — Partial

[public/app.js](../public/app.js) `load` and `runAction` allow same-tab retry if storage survives. [journal.ts](../journal.ts) `perform` commits state with receipts for safe replay after lost acknowledgments. Capture can fail before commit with a generic 502. Pending actions can block new submissions. `prepareWords` exposes failures for retry. Pending grading resumes on reopen. Failed curation can silently leave an empty pool (11).

[tutor.ts](../tutor.ts) `runSituation` limits turns and time. [curation-report.ts](../curation-report.ts) `curate` allows 20 minutes without SDK retries. Reader growth retries after 1, 5 and 30 minutes. [journal.ts](../journal.ts) `worker` can retry thrown failures indefinitely. Provider keys are read server-side ([journal.ts](../journal.ts) `engine`, [reader-model.ts](../reader-model.ts) `runReaderModel`). Missing OpenAI configuration selects demo mode. [journal.ts](../journal.ts) `applyGenerated` logs error text, so redaction still needs testing.

**Next · M** — Apply [/server/hosted-runtime-controls.ts](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/hosted-runtime-controls.ts) `runHostedProviderWork` across dispatches. It blocks new work and counts active calls. Bound retries, concurrency and shutdown. Inject 429s, timeouts and lost replies. Check restart, notices, duplicate effects, stopped dispatch and synthetic secret redaction.

### 6. Inconclusive grading — Missing

[journal.ts](../journal.ts) `mutate` saves unmatched recall and revision answers in `pendingRecall`. On timeout, `prepareMissFeedback` and `applyGradedFeedback` retain the answer and announce unavailable feedback, yet commit `rule_fallback` as incorrect. [public/app.js](../public/app.js) `attemptContent` shows “Review”. [retry-feedback.test.ts](../retry-feedback.test.ts) confirms a missed signal even on provider failure. Open writing can retain a null grade.

**Next · M** — Show “Answer saved. We couldn’t judge whether this alternative fits.” Preserve the submission without credit, misses, review or scheduling effects. Test invalid responses, timeouts and expired claims after restart.

## Join-up outcomes

### 7. Bring something — Partial

[public/capture.js](../public/capture.js) `createCapture` starts text, photos and links together. `uploadDraft` keeps a failed upload in memory for resending. [public/reading.js](../public/reading.js) `createReading` handles import, including PDF. [public/app.js](../public/app.js) `runAction` checks the capture result or document ID after [journal.ts](../journal.ts) `perform` commits. [journal.ts](../journal.ts) `keepCapture` saves a photo without interpretation. Free capture can still route a word from unverified model transcription ([situations/capture.ts](../situations/capture.ts) `validate`).

**Next · S** — Offer “Retry upload” on failure. Test an unreadable synthetic image through both paths, including reload. Verify the original survives without unsupported practice. Check the live model separately.

### 8. Come home — Partial

[public/scrapbook.js](../public/scrapbook.js) `practiceOffer` and `readingOffer` resume work without compulsory review. `buildScrapbook` groups by conversation, document or loose ends. [public/app.js](../public/app.js) `sourceHref` reopens some sources. [record.ts](../record.ts) `events` and `judgments` separate evidence and interpretation, but there is no chronological History grouping settled encounters with current judgments and related actions. Board removal leaves learning history intact. [journal.ts](../journal.ts) `mutate` can flag an exercise or withdraw a form.

**Next · M** — Show one encounter type by stable event ID in time order. Reopen the original beside the latest interpretation, let the learner question or correct it and suspend dependent work.

### 9. Stay absorbed — Partial

[public/app.js](../public/app.js) `setTutor` supports dismissal and focus return. `currentPracticeDraft` ties text to a card and presentation. `originalTutorNoteHref` takes some cards to Scrapbook. No in-place aside combines origin inspection and new capture.

**Next · M** — Reuse the panel for one linked source and a text stash. Verify that closing the panel and pressing Escape each restore the same card, draft and focus.

### 10. Be heard about priorities — Missing

[public/app.js](../public/app.js) `attemptContent` offers “Less of this topic”. [journal.ts](../journal.ts) `mutate` stores that negative preference for [curation-pool.ts](../curation-pool.ts) `collectCuration`. No editable ambition visibly shifts the mix.

**Next · M** — Accept one plain-language goal, give matching eligible exercises a small preference and show why one appeared. Compare the same pool before and after clearing the goal.

### 11. Finish and return freely — Partial

[journal.ts](../journal.ts) `mutate` (`wrapPractice`) and [session.ts](../session.ts) `settleWrap` park unrelated cards. Wrap up can still require follow-ups before finishing. [public/app.js](../public/app.js) `renderSessionEnd` distinguishes complete, exhausted and failed. But [curation-worker.ts](../curation-worker.ts) `replenish` defers failed generation and [journal.ts](../journal.ts) `deal` can report exhaustion. [session.test.ts](../session.test.ts) reproduces this and recovers on replenishment.

**Next · M** — Carry preparation failure through to “Practice paused” with retry when no fallback remains. Test chosen finish, genuine exhaustion and outage independently.

## First two-account hosted test

1. Package the journal and pinned assets behind restricted Clerk access. Keep model dispatch off and use two synthetic accounts.
2. Bind every request and worker to its learner. Test account switching, sign-out and disablement during a pending save.
3. Run concurrent captures with colliding IDs and distinct markers. Swap links and JPEG IDs. Delay saved-text lookup work, inspect stubbed model inputs and verify neither account reads or changes the other.
4. Exercise provider stop and restart before enabling real calls.

Selective restore was proposed in this audit. See the [current recovery limits](../hosted/RECOVERY.md).

**Evidence limits** — 168 focused offline Node tests passed. A simulated DOM retained a failed upload and submitted once on retry. Replaying a photo save over offline HTTP produced one item. Browser launches failed before rendering. Hosted isolation, full recovery, real outages and live-model image judgment remain unverified.
