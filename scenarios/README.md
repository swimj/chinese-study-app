# What should the Journal remember?

A learner brings something from their day, gets help and goes back to what
they were doing. Later they want to find the original and spend a few minutes
practising what the tutor picked. Run these checks before and after changing
how the Journal stores work.

From the repository root, install dependencies with `npm ci` and Firefox
with `npx playwright install --with-deps firefox`. Run **`npm run test:scenarios`**.
CI runs the command twice against SQLite on Journal code changes.
The [PostgreSQL job](../.github/workflows/journal-postgres.yml)
runs the same scenarios against the production package. See the
[setup commands](../hosted/RUNBOOK.md#verify-a-release-without-outside-services).

## Coverage plan

| Learner path | What the scenarios check |
| --- | --- |
| [Keep a line or photo](capture.test.mjs) | Just keep it saves one piece without opening a conversation. A failed upload leaves the line intact. The original JPEG and selection reopen after restart. A conflicting retry cannot replace the photo. |
| [Ask and follow up](capture.test.mjs) | Answer a clarification about a screenshot after leaving. Tutor gets the pixels, region and question. A text follow-up carries the earlier exchange. Losing a committed reply still leaves one promised note. A broken model stream leaves no half-turn. |
| [Keep a word](capture.test.mjs) | Retry failed preparation. Even a word the tutor declines to teach stays in the Journal with its explanation and source. |
| [Chat on the side](chat.test.mjs) | Overlapping sends, retries and a stale tab leave two separate conversations. An older client can resume a closed chat and request a reflection about the right lines. |
| [Read my article](reading.test.mjs) | The bookmark, exact saved occurrence and margin discussion survive a newer version at the same URL. If the app stops after Tutor promises to keep a word, the save finishes on restart with a link to the passage. A request in the margin produces one exercise about that passage. |
| [Look up an expression](reading.test.mjs) | The models receive the pointed occurrence and its context. A meaning learned from a selection helps on a later tap. Check that answer in context and flag it. After restart the earlier decision and feedback remain distinct. |
| [Learn a word and come back](practice.test.mjs) | Carry a sentence through selection, teaching, recall and a fresh scheduled review. Resume the unfinished card. Ask about yesterday’s answer without changing today’s question. Remove a word from practice and undo without losing the original. |
| [Finish a few minutes of practice](practice.test.mjs) | A restart during grading preserves the submission and an unrelated save. The grader gets the cue the learner saw. Two tabs can retry a valid alternative for one credit. Wrap up keeps both successes owed after a miss. Recall eligibility follows local midnight and overlapping time counts once across 4 a.m. |
| [Use the screens](browser.test.mjs) | Follow a Home preview into Tutor and find the note through History before and after reload. Save a word, return to its lesson, reload mid-answer, submit and finish. |

The separate [browser suite](../README.md#checks) checks [photo selection](../browser-tests/stash.spec.mjs),
[chat drafts](../browser-tests/chat-rail.spec.mjs), [reading and bookmarks](../browser-tests/reading.spec.mjs)
and [practice controls](../browser-tests/practice-actions.spec.mjs) in more detail.
Run it with `npm run test:browser`. It uses its own offline fixtures, Chrome
and a small set of WebKit phone cases. The learner scenarios keep Firefox.

## Running against a different server

[The launcher](setup/journal.mjs) defaults to SQLite.
`bash hosted/test/postgres.sh scenarios` uses [the hosted setup](setup/hosted.mjs)
with a disposable PostgreSQL 17 cluster, two invited accounts and real
web and worker processes. The browser uses a simulated Clerk session.
`bash hosted/test/postgres.sh browser` repeats the browser paths at phone
width and runs [additional journeys](../hosted/test/screens.test.mjs). Each test builds its
own history through the screens' requests. Restart waits for process exit,
then opens the same temporary storage on a fresh loopback port. Preparation
waits on Model activity because reading the practice deck can change it.

The [preload](setup/preload.mjs) controls the server's clock and outbound
traffic and reports a conflict if another process takes the chosen port.
The [launcher](setup/server.mjs) then starts the server once on a fresh port.
Other startup failures stop the scenario immediately.

[Provider replies](setup/models.mjs) replace the network after the
app has built its model requests. Tests inspect the material sent and the
resulting work. They cannot judge the real tutor's Mandarin or choices.

These are small, single-learner journals with the bundled seed dictionary.
Large histories, long graduation schedules, every card type, external
intake, web fetching and PDF extraction need separate checks. Pasting text
exercises reading without a live site. The tests make no claims about
migration or user isolation.
