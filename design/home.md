# Coming home to the Journal

**28 December 2026 · Journal first.** This note explains the
[Home layout](../DESIGN.md#home-and-the-rooms), what a learner can
reopen and what the [study previews](https://github.com/swimj/chinese-study-app/pull/939)
simulated.

## What the learner sees

**First visit.** “What’s come up in your Chinese lately?” sits above
**Stash anything**. Someone on the train can photograph a notice, point to
one character and keep the whole picture. A reader can bring an article.
History appears with the first dated entry.

**Coming back.** Keep Stash at the top. Put Practice and Read side by side,
then give History the full width. Someone can continue 河边的报刊亭 at
46%, find yesterday’s question about changing plans or try a short exercise.
The practice offer stays general. The study imagined an exercise about
suggesting another day while still sounding keen. Showing a connection
like that depends on knowing what the exercise actually draws on.

**After a week away.** Keep the bookmark and the dates. Let the learner
pick up an old thread or bring something new without taking stock of a
backlog. **When practice is quiet or finished**, make the article easy to
reach and leave room for the record.

## Why this direction

Justin described “a reliable place for me to put the things that I
encounter in my learning journey.” Stash answers where to put something.
Practice and History let the learner see what has accumulated. Read feels
a little separate, but it gives someone with an article an obvious way
in. Keep it for this iteration.

A blank composer lost the care in the different ways to bring something
in. Four equal rooms asked the learner to choose a tool before seeing what
they could do. Journal first keeps the plain serif page, coloured actions
and 加油 mark. The learner’s own material gives the page its character.

The tutor can help choose an activity by making reading inviting after
practice. Repeating yesterday’s word gave little help with that choice.
Set the tutor banner aside. Revisit a more direct invitation to try a
harder task or reconsider a goal when the answer can change what happens.

## What goes where

| Area | On Home |
| --- | --- |
| Stash anything | Lead with **Photo or screenshot**, **A word**, **A phrase or line**, **Ask a question** and **Actually anything**. Preserve pointing, optional context, guided choices, **Just keep it**, receipts and [quiet previews](stash-anything.md). |
| Practice | Keep a short invitation when ready. A save carries no promise of practice. |
| Read | Show the title, place and **Continue reading**. Keep Library and importing within reach. |
| Talk and the chat bar | Keep **New chat** and conversation tabs along the bottom. Open a thread from History or choose **Talk** beside it. |
| Scrapbook and Journal activity | Link to Scrapbook beside History for grouped browsing and archives. Keep detailed activity available separately. |
| Tutor tab | Keep Tutor on the right of the bar. [Follow up](tutor-about.md) should carry the subject of the exchange. |

## History

Read from the newest day down. **Earlier entries** adds another 15 rows.
Calendar days follow the device time zone, including when the learner travels.

- **Read** shows each visited reading once, at its last recorded visit.
  Open the title to resume at the bookmark. Lookups and questions in
  the reader stay with the reading.
- **Saved** opens the exact piece in Scrapbook, including a quiet save,
  a practice save or a ChatGPT note. A saved word takes the place of
  its Stash request. Archived groups and deleted pieces follow
  [Scrapbook visibility](../public/scrapbook.js).
- **Asked** opens Tutor and **Chatted** opens Talk, including a chat
  closed from the bar. The first learner message supplies the date and
  up to 200 characters of text. A photo can use the selected action.
  A small count shows how many more learner messages followed.

[Exchange grouping](../src/tutor/exchanges.ts) runs separately for Tutor
and each conversation. Stash starts a new exchange, as does choosing a
different subject in Tutor or returning after at least three hours.
A reply to a clarification stays with its original even after that gap.
Later replies leave the original date in place.

The Journal uses the message’s own timestamp or an event with the same
ID. Undated questions stay in Tutor and Talk, linked below the record.
Undated saves stay in Scrapbook. No dates come from nearby entries.

## Still open

Phone uses the same order in one column. Recent entries can start below
the first screen. Leave touch navigation for a separate decision.
Completed sessions, tutor descriptions, exercise explanations and goal
check-ins remain outside this record.

**What the sketches simulated.** The journals, photo, replies, dates,
bookmarks, History, summaries, links, practice rationale, exercises,
corrections and goal changes were scripted. The room previews stand in for
real destinations. The richer descriptions in the screenshots go beyond
the first ledger. No model judgment, grading or persistence was tested
by those previews.
