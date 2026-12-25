# Local PostgreSQL import rehearsal

The operator successfully transferred a stopped, sealed Journal snapshot
into a private PostgreSQL 17 database on the source Mac. The source check,
load, comparison and repeat load agreed on the inventory. The load took
1.140 seconds including validation and the comparison before commit. The
separate comparison took 373 ms and the repeated load took 363 ms. Both
verified the completed import. These are local timings for one snapshot.

The Journal was stopped for **at least 4 minutes 44 seconds**. The operator
measured 284 seconds from the first seal to the local server restart.
That interval includes the time zone correction and omits the earlier
shutdown and initial copy. The PostgreSQL load ran after restart.

## What came across

| Part of the Journal | Result |
| --- | --- |
| Saved material and conversations | Saved and hidden material, conversation threads, turns, reflections and notes matched. |
| Reading | Imported texts, places, bookmarks and annotations matched. |
| Practice | Cards, answers, attempts, scheduling evidence and session state matched. The two stores gave the same due work at the same instant in the saved time zone. This checks the schedule before deck limits or new preparation. |
| Screenshots | Learner and developer images matched byte for byte. No unreferenced images were reported. |
| Lookups | Decisions and wrong flags matched. Some historical lookups no longer have an identifiable source in the original. Their records were retained. |
| Learned words | The current catalog, learned senses and records of how the catalog grew matched. |

Some original events have no recorded time. No times or lookup sources
were guessed. The snapshot had an open practice session, prepared work
ready to use and unfinished activity records. Import preserved that state
without resuming the work. An unfinished activity record alone does not
prove there is a task to retry.

## Differences and limits

The first source check refused a mismatch between the supplied and stored
time zones before import. The operator preserved that seal, confirmed the
saved zone, took a separate stopped copy and used a fresh destination with
the matching zone. For a future move, confirm the last browser's zone
before the stop window.

The owner accepted all five [exclusions](IMPORT.md#what-the-inventory-covers). The
previous word catalog was a recovery copy. The SQLite shared-memory index
and physical file layout have no role in PostgreSQL. There were no retired
automatic pictures or local process owners to discard. Sign-in state,
unsent drafts and browser preferences are outside the stored journal.

The operator reported the socket-only cluster and disabled, non-synthetic
operator status. The destination had no sign-in binding. No worker ran
against it and no model calls were made by the rehearsal. We did not open
the imported data through the app. Enabling an account with a live worker
could send pending work to model providers immediately, before sign-in.
A synthetic account would allow the scripted tutor to grade real work.

The operator confirmed that the original local Journal worked after restart
and removed the temporary database, its scratch space and both sealed sets,
including their manifests.

## Before the move

Repeat the [stopped-copy procedure](REHEARSAL.md) on current data. Later
local changes are absent from this snapshot. Confirm the final release,
language assets, zone, capacity and intended operator identity. Finish
drafts, stop all local changes through cutover, and repeat the comparison
while disabled. Decide when to resume pending work with a properly configured
live worker. The rehearsal establishes local transfer fidelity. It does
not test a deployed environment, sign-in, live grading or provider behavior.
