# Coming home to the Journal

**29 December 2026 · Stash and History.** This note explains the
[Home layout](../DESIGN.md#home-and-the-rooms), what a learner can reopen
and how this round builds on the [arrival study](https://github.com/swimj/chinese-study-app/pull/939).

## What the learner sees

**First visit.** “What’s come up in your Chinese lately?” sits above
**Stash anything**. Someone on the train can photograph a notice, save it and
come back to a single character later. A reader can bring an article.
History appears with the first entry.

**Bringing something in.** A learner saves 透透气 and starts typing another
word. The tutor’s reply appears under Stash. They can keep typing or open
the reply where they were working. **Done** brings back the draft. When
the exchange has a visible History row, the opening line folds towards
it. Reduced motion skips the gesture. The record already exists.

**Coming back.** Yesterday’s question might be enough to jog someone’s
memory. Open its short preview in History while leaving Stash alone.
**Reopen question** puts the exchange in Stash’s place for a longer look.
Use [Follow up](tutor-about.md) to attach a specific answer to the next
message. **Done** or Back returns to the row. A reading can take the
learner straight to their bookmark. A word can be complete in its row.

**After a week away.** Keep the bookmark and the dates. Let the learner
pick up an old thread or bring something new without taking stock of a
backlog. **When practice is quiet or finished**, make the article easy to
reach and leave room for the record.

## Why this direction

Justin described “a reliable place for me to put the things that I
encounter in my learning journey.” Stash answers where to put something.
Practice and History let the learner see what has accumulated. Read feels
a little separate, but it gives someone with an article an obvious way
in. Give each a quiet row below Stash, keeping the reading title, excerpt
and progress in view.

We tried two ways of staying with a question. Answering under Stash felt
natural on arrival. Sending a new question straight across the page split
attention. On return, browsing answers in History let someone look around
without losing the work in front of them. Keep both gestures. A shared
heading and white space between the two areas help them read as one page.
A vertical divider and another pair of columns for Practice and Read made
the page feel split.

The learner can feel remembered through what they can pick up again.
Reserving a third of the window for a running transcript left a blank
space in Home and Read. On desktop, History now sits beside Stash.
In other rooms **Ask** opens a resizable window above the bar. The reader
uses the space beside the passage before giving up lines of text.
**Home** stays at the left of the bottom bar, even deep in a reading.
A bookmark belongs to that passage. This is the first example of the
[room controls](../DESIGN.md#rooms) principle.

A blank composer lost the care in the different ways to bring something
in. Four equal rooms asked the learner to choose a tool before seeing what
they could do. Journal first keeps the plain serif page, coloured actions
and 加油 mark. The learner’s own material gives the page its character.

The tutor can help choose an activity by making reading inviting after
practice. Repeating yesterday’s word gave little help with that choice.
Set the tutor banner aside. Revisit a more direct invitation to try a
harder task or reconsider a goal when the answer can change what happens.

### Questions in Read

On 29 December 2026 Justin tried two versions of **Ask** on a word in
the reader. He chose **A**, keeping the answer beside the sentence. A
marker returns to that exchange. **B** carried the selection into the
question window. It gave the learner one place to type at the cost of
looking away from the passage to read even a short translation.

The tension in A was how to ask about the scene as a whole. The bar
already offers **Ask** without a selection. **All questions** opens that
same window from the margin. Both views draw on recent exchanges in
this reading, so the learner can go from a word to the scene without
explaining the word again. A direct translation and thinking aloud both
fit there. Neither needs its own button.

We dropped **Chat about this** because it started a separate partner
conversation for a job the tutor already covers. Existing partner chats
open in their windows on the bottom bar. The [reading map](../DESIGN.md#questions-while-reading)
describes the remaining controls.

**Follow-ups.** Defer word lookup inside margin replies. It could help
with unfamiliar Chinese in an answer, but opening a second popup inside
a short aside adds another place to lose focus. Revisit if readers get
stuck there. Collecting whole passages for enjoyment is a separate idea.

## What goes where

| Area | On Home |
| --- | --- |
| Stash anything | Lead with **Photo or screenshot**, **A word**, **A phrase or line**, **Ask a question** and **Actually anything**. Offer photo exploration now or later. Keep optional context, guided choices for lines, receipts and [quiet previews](stash-anything.md). |
| Practice | Keep a short invitation when ready. A save carries no promise of practice. |
| Read | Show the title, place and **Continue reading**. Keep Library and importing within reach. |
| Chats | **New chat** and chat tabs stay along the bottom. **Resume chat** in History opens the window at the exchange. |
| Questions | Open a reply in place. Resume a draft or find a waiting clarification beside Stash. |
| Saves | Open the original and see what happened to it in History. |

## History

**One invitation before the dates.** Choose at most one photo marked
**Come back to this** from the previous visit. Show a thumbnail, a short
tutor observation when available and **Explore**. The learner can ignore
it. Opening or dismissing it restores its original dated position. Keep
a direct link to that date working, and never list the same photo twice.
A new save cannot promote itself on the page that made it.

Home gets the 15 newest row previews. **Earlier entries** fetches the
next 15. If the request fails, the learner can retry with the current
rows still in place. A day’s words count as one row however many there
are. Calendar days follow the device time zone, including when the
learner travels.

Opening a save or reading fetches its contents. A saved link loads
through the right row, even on a fresh visit. Back restores the open row,
disclosures and place in the list. As a save finishes, refresh the rows
the learner has reached and keep their place.

- **Read** shows each visited reading once, at its last recorded visit.
  Without a recorded visit, use its latest dated save or list the reading
  under **Undated saves**. Keep **Continue reading** above **Saved here**.
  Show three saves, then a disclosure for the rest. Include whole passages
  and margin discussions. **Open passage** follows the original selection.
  Use the recorded anchor or reference to place a save here. A matching
  word elsewhere in the article tells us nothing about where it was saved.
  Archive removes a reading from the
  Home offer and active Library, keeping its History row. Delete also
  hides that row. Both keep the day’s saved words and notes, working
  passage links, bookmarks and practice. Reimporting the same reading
  makes it visible again. See [reading visibility](../public/reading.js).
- **Saved** gathers the day’s words at the most recent word save, across
  visits. One word keeps its own title. For several, the row names up to
  three and gives the total. Open it to read the words, pronunciations,
  meanings, examples, translations and learner notes without leaving Stash.
  Name the reading beside its words. A source link can reopen a message,
  practice answer, passage or original ChatGPT note. Back returns to the
  link in the row the learner used, even for words that appear twice.
- Stash words replace their intake requests. For popup selections and
  plain text kept without analysis, History treats up to eight letters,
  digits or middle dots containing Mandarin characters as a short expression.
  A popup save uses the last matching answer at save time from the learner’s
  own lookup record. If it’s missing, ambiguous or flagged, show the sentence
  instead. Longer passages stay with the reading.
- A new Stash word shows its linked dictionary reading and meaning with
  the example from intake. Show the explanation’s wording while a new
  meaning is pending or if it stays local to this save. Offer the same
  switch here as in Tutor. Update the expanded row in place and keep
  its date. Older words retain their saved wording.
- When the Journal links a popup lookup to an existing or new sense in the
  learner’s dictionary, History shows that sense’s current pinyin and meaning
  on the next refresh. A check in context can replace the link if it still
  matches the saved selection. History uses the original wording while the
  decision is pending, when the meaning belongs only to the passage or when
  the sense is no longer available. The recorded answer stays unchanged.
- Photos, lines and ChatGPT notes keep individual rows. Show the source
  and full text, folding long text behind **Read in full**. Leave a review
  open as it changes. Show the tutor’s reason, words, corrections and
  practice material. Let the learner retry the review or an individual
  word and open a waiting question. History has no delete action.
- **Noted** distinguishes a discussion in a chat margin from a word saved
  from the same message. It also keeps a passage reachable if its reading
  has been deleted from the Library.
- **Asked** reopens an exchange and **Chatted** resumes a conversation, including a chat
  closed from the bar or archived in an older journal. The first learner
  message supplies the date and up to 200 characters of text.
  A small count shows how many more learner messages followed.

A kept photo or a photo in the opening message of a question or chat
appears as a small picture beside the entry. Use the learner’s question,
note or chosen action when available. For a photo alone, show the time.
A later attachment stays in its conversation.

Open the row to see the whole photo with the [marked detail](stash-anything.md#a-photograph-can-come-first)
and its caption. **View full size** opens it over Home.
**Actual size** lets the learner pan across a large picture. **Close** or
Escape returns to the open row, keeping the learner’s place and Stash draft.

**Explore this photo** reopens the [photo conversation](stash-anything.md#a-photograph-can-come-first)
in Stash’s place. **Done** restores the draft. Open a linked word in its
day’s saved words to see the picture with the oval used for that word.
Older photos keep their original marks and full-size view.

Only visible rows request thumbnails. The Journal makes each one from the
learner’s original on demand, including older photos. Opening a row requests
the original. If a picture is unavailable, keep its text and any conversation link.

[Exchange grouping](../src/tutor/exchanges.ts) runs separately for Tutor
and each conversation. Stash starts a new exchange, as does choosing a
different subject in Tutor or returning after at least three hours.
A reply to a clarification stays with its original even after that gap.
Later replies leave the original date in place.

The Journal uses the message’s own timestamp or an event with the same
ID. Undated questions stay in their conversations, linked below the record.
The **chats** link there lists chats with undated learner messages or
only partner replies. A chat with dates for some learner messages appears
in the list and keeps its dated exchanges in History.
**Undated saves** appears there only when needed. It opens a plain list
with the same details. No dates come from nearby entries.

Stash receipts and **Original tutor note** links use `#home/save/` followed
by the URL-encoded piece key. Resolve the key against visible saves before
paging, including the undated list. Open and focus the row, or the exact
word in a group. Old `#scrapbook/piece/…` links open the matching save
or the original passage for a margin note. Unknown and deleted saves,
`#saved` and old list and archive links lead to plain Home.

History keeps previously deleted conversations, saves and margin notes
hidden. Saving a deleted word again brings it back. Archive, restore
and delete apply only to readings in the Library.

## Still open

The phone keeps one column and full-screen chats. Recent entries can start below
the first screen. Leave touch navigation for a separate decision.
How a longer
conversation might be distilled, when the tutor should volunteer a next
step and how to share memory across chats remain open.
Completed sessions, tutor descriptions, exercise explanations and goal
check-ins remain outside this record.

**What the sketches simulated.** The journals, photo, replies, dates,
bookmarks, History, summaries, links, practice rationale, exercises,
corrections and goal changes were scripted. The room previews stand in for
real destinations. The richer descriptions in the screenshots go beyond
the first ledger. No model judgment, grading or persistence was tested
by those previews.
