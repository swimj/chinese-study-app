# The journal's interface

**Status: a living document.** Items are **Settled** (agreed with Justin),
**Observed** (what the build does, dated) or **Open**. Small factual fixes go
straight into the text. Bigger thinking is added, dated, under
[Feedback awaiting the rewrite](#feedback-awaiting-the-rewrite) and folded in
at the next rewrite. Decisions are added to the [log](#decision-log).

This document is for anyone shaping what the learner sees and touches: Home,
the rooms, the tutor and the conversation partner, and the phone.
[The learning model](MODEL.md) covers what is practiced and why.

## Focus now

[Home](design/home.md) gives the learner a place to put something and a
record to come back to. Stash and History share the page. A reply can
be a passing acknowledgement or the beginning of a longer conversation.

## What opening the app should feel like (settled)

1. **"I want to do a little Chinese, but I don't know what."** The intent is
   vague, close to the urge to doom-scroll. Home offers a few options that
   are different enough from one another that one of them fits the learner's
   mood and setting.
2. **"What am I in the middle of?"** The interesting progress is the work in
   motion, not a record of what went well.
3. **"Oh, that's me."** The page shows the person who put themselves into
   it, the way a MySpace page did, even in its chaos. Today's dominant
   platforms rarely allow that.

## Home and the rooms

| Room | What Home offers |
| --- | --- |
| **Practice** | Start or resume Daily mix or see when practice is ready. |
| **Read** | Resume a reading, open the latest visible import or bring a reading. **Library** opens a short list with the full collection in reach. |

**Stash anything** offers five choices first. **A word**
starts word intake and **Ask a question** goes straight to the tutor.
When a word has several common meanings, name the choice in the reply
and put the other reading and meaning on a single **Switch to** button.
Keep the choice available in History after the preview fades.
With **A phrase or line**, keep the original or ask for help.
**Photo or screenshot** offers **Explore this** and **Come back to this**.
Both keep the picture first. Explore opens a short tutor observation in
Stash’s place. The other choice lets the learner leave immediately and
brings one picture to the top of History on a later visit. In either
case a learner can circle a detail in a follow-up or open a word in the
reply and choose to keep the picture with that use of the word.

**Actually anything** accepts free input,
offers optional context for Chinese text and opens import for a standalone
web link.

Keep the entry, picture and controls in place until the journal confirms
the submission. After a short wait, show progress on the chosen action.
Go straight to the receipt, tutor preview or reading import. If the
journal can't confirm a save, offer **Retry** beside the entry.

During a longer wait, **Keep stashing** returns to the five choices.
The learner can send the next entry immediately. History shows the
outstanding entry, then the result. A tutor reply appears there without
opening a preview. A soft green shade marks a new result until the learner
opens the row or four hours pass. **Not saved** stays at the top of History with
**Retry** and **Edit**. Editing there leaves the new draft in place.

The [design spec](design/stash-anything.md) follows one sentence and one
photo through these decisions.

Rules for the landing page:
- **Nothing goes on Home that doesn't lead somewhere.** The one exception is
  a single, deliberate decorative touch.
- **Show what the learner can do in each room.** “Resume practice” and
  the time left to the daily target tell the learner what to expect.
- **Purpose comes before tidiness.** A crowded page where every item has a
  reason is acceptable for now. Actual use will show how things should sit.
  If crowding becomes a problem, the time dimension can help: rotating what
  is shown rather than showing everything at once.

On a first visit, “What’s come up in your Chinese lately?” appears
above Stash. Practice and Read each get a row below it. On desktop
**History** sits beside Stash under one heading. On a phone it follows Read.
The page scrolls through longer Stash flows.

Open a History row to read a save in full or return to its source.
The day’s saved words share one expandable row. Each reading gathers
its words and margin notes under **Saved here**. A question opens in
Stash’s place on desktop. **Done** restores Stash. **Earlier entries**
reveals more in place. Returning keeps the open list and draft.
[How History groups entries](design/home.md#history)

The first draw reserves the final layout, even on a slow connection.
Offers, previews, progress and chat tabs fill their places as they arrive.
A control that depends on the journal stays out of sight until it belongs there.

The small 加油 mark is Home’s one decoration. A white page, serif text,
blue links, thin form borders and solid primary buttons give the rooms a
shared appearance. The reader keeps its controls at the edges of the passage.

### Rooms

**Would this control still make sense in the next room?** Home and chats
stay on the bottom bar wherever the learner goes. Controls that act on the
material in front of them belong near that material. This keeps Home within
reach halfway through an article and leaves room for each activity to have
its own tools.

- **Read** keeps Library, Set bookmark and Go to bookmark
  in the left margin. When the margin would crowd the passage, they sit
  above it. The passage scrolls independently. **Library** lets the learner
  resume a recent bookmark or import a reading. **Up next** limits the
  ordinary reading order to five titles. **All** opens the active list
  and **Archived** holds readings set aside. Keep the list still while
  the learner selects titles, with one action for the whole selection.
  Archive is reversible here. Confirm deletion and explain what stays
  before applying it. A passage link still opens the original text with
  its status beside Library. [Questions while reading](#questions-while-reading)
  stay with that reading.
- **Practice** shows one card at a time. A quiet progress mark with an
  accessible name shows how much of the [daily target](MODEL.md#daily-practice)
  the learner has reached across short visits. Reaching the mark leaves the
  next card available when there is useful work. **Wrap up** finishes open
  work and shows a session summary with **Practice again**.

  After the last prepared exercise and its follow-ups, **Good time for a
  break** explains how the pause helps the tutor plan the next exercises.
  **Back home** is the main action. **Check again**, **Open Library** and
  today’s practice time stay in view. Home’s ticket echoes the status.
  Both surfaces distinguish exercises saved for later, preparation failure
  and a first visit with no exercises. When an exercise becomes available,
  **Continue practice** or the Home ticket starts it.

  A link from Tutor opens one answer with its original prompt and feedback.
  The learner can **Ask** or flag it, attach a developer note and return to
  the current practice view.

### Lesson sentences

The example itself introduces the expression. As soon as the sentence
appears, a bold highlight picks out the words to learn. For 把…看得太绝对,
the marks fall on **把** and **看得太绝对**, leaving the object between
them plain. In a correction lesson,
only the corrected example carries the mark. If the expression is
missing, the whole example stays plain.

In a [contrast lesson](design/practice-curation.md#contrast-lessons) both
names appear immediately. Continue adds the second example below the
first. Each sentence highlights its own expression.
**I already know this** (K) stays available through the unanswered quiz.
The separate **Not worth studying** disclosure names each expression so
the learner can withdraw just one.

Hovering over a word
shows only its pinyin, even in a highlighted expression.
Moving to punctuation or away from the word hides the preview. The spaces
in the saved reading define the words. If the sentence has no unique match,
hovering over it shows the complete reading.
Each line reserves space so the Chinese, translation and Continue stay still
even when the sentence wraps.

The phone layout keeps a **Pinyin**
button beside the Chinese so a tap on a word still opens lookup. On a
desktop without touch input the button appears on keyboard focus. It toggles
the whole reading, which stays open as the pointer moves. Moving focus
away closes it. Escape dismisses either the preview or the whole reading.
A sentence without a reading has no button or reserved space.

### The chat bar

**New chat** starts a thread with the conversation partner. Each chat
has a coloured tab and a small window. Open windows take priority on the
bar, with recent chats filling the available places. **+N** counts the folded chats and
expands to show their titles and close buttons. Opening one brings it onto
the bar. Desktop windows can sit side by side. On a phone, one tab opens
into a full-screen chat and **Back** tucks it away.

On desktop, dragging the striped upper-left corner enlarges
one chat up to 55% of the viewport width and 70% of its height. Windows
share the space available beside the tutor. Each remembers its size until
reload. **↺ Reset size** returns that chat to its standard dimensions.

The **×** on a window, tab or folded chat immediately removes it from the
bar and clears its draft. A reply in progress finishes in the background.
The journal retries quietly if it can't save the close. Once saved, the
chat closes across devices. Closing an empty new chat removes it from the journal.
A chat with messages keeps its
history and its contributions to practice.

**Resume chat** in History opens the window at that exchange. Saved words
and notes lead to the exact message, with any linked discussion beside it.
The **chats** link below History lists chats with undated messages. Opening
a closed chat puts it back on the bar across devices. On a phone, **Back**
returns to the same row with Stash and History as the learner left them.

On desktop Home a reply appears just below Stash. A preview
shows the tutor's own words for about eight seconds. Focus or hover pauses it.
Previews wait their turn. On phones the
preview moves to the top if it would cover the form. Opening a preview
highlights that exchange. Reading a completed reply leaves the composer
alone. **Follow up** selects the exchange for the next message.
[About and room context](design/tutor-about.md) explains how that selection
travels with a draft and when it expires.
A waiting clarification remains available beside Stash and in the
question header. The same composer carries an unsent draft across rooms.

The **Ask** tab in other rooms opens a resizable question window alongside
chats. On phones a question fills the screen and **Back** returns to
the room.

### Questions while reading

**Settled, 29 December 2026.** One reading has one conversation with the
tutor. A margin marker is a way back to a particular exchange. When the
learner asks about 搁着 and then asks “Why mention the tea?” from the bar,
the tutor sees the earlier exchange. Changing readings changes the recent
questions the tutor sees.

| What the learner wants | Where it happens |
| --- | --- |
| Keep reading | Leave the passage plain. Library and bookmarks stay within reach. |
| Check a meaning | Tap a word for its sense here. Select a phrase for **Look up**. |
| Keep the expression or a thought | **Save** or **Save with note**. Personal notes stay at the selection and out of **All questions**. |
| Get a translation, ask for more detail or try an interpretation | **Ask** on the selection opens the margin with the words and their sentence. The marker reopens the replies. |
| Ask without selecting text or connect several answers | **Ask** on the bar and **All questions** in the margin open the same reading history and composer. Follow a quote back to its discussion. |

The margin and the question window keep separate drafts. On desktop,
use the space beside the passage first. Shift the column just enough to
clear a chat without rewrapping the lines. Shorten the reading area only
when the text, markers and controls cannot fit alongside the window.

Chat messages use the same margin interaction on a word. In Tutor,
**Ask** attaches the selection and sentence to the next message in the
conversation already open. See the [reader trial](design/home.md#questions-in-read)
for the alternatives and follow-ups.

### Two characters: where structure lives

**Observed, 29 December 2026.** Questions and chats still use different
model instructions and histories. The interface lets the learner start
with what they’re doing. Whether these conversations should share more
memory is open.

- **The tutor** is the structure: framing, beats, explanation, debrief,
  practice. Its conversation spans rooms. English cues and explanations give
  the meaning in everyday words while keeping the speaker’s tone. An English
  idiom works when people actually say it, as in “go through the motions”
  for 敷衍. In the proposed
  [project scenes](#projects-and-scenes), it would introduce and debrief
  a scene while the partner plays it.
- **The partner** is the openness. It is inside the bubble with the learner
  and mostly unaware that it is part of a learning system. It never takes a
  teacher's stance, but it does what a friend would:
  - **explains a term when asked,** or when the conversation needs it, the
    way a native-speaker friend explains climbing vocabulary at the gym;
  - **checks its understanding** when the learner is unclear. Confirming
    ("you mean …?") naturally recasts the idea in a more natural way. If the
    guess is wrong, asking for clarification is what a friend would do.

  Grammar patterns and natural expression belong to the tutor. What the
  partner explains or recasts can count as teaching. See the
  [teaching records](MODEL.md#teaching-and-follow-ups). After five quiet
  minutes, the Journal privately checks new chat messages for points
  worth practising.

### Phone

Phone and desktop share the same rooms, Stash choices and chat bar. The
grid stacks in narrow spaces, and phone chats open one at a time.

## Later

- **Personalization.** Learners could arrange their own content, practices
  and decorations within a shared frame.
- **What's alive.** A handful of post-its, not twenty, for recent points that
  are still solidifying, perhaps cycling. Each one leads with its tie to the
  past (the moment or scene it came from), with the language point
  underneath. They are decoration with a hint of study.
- **The growth arc.** Traces on a piece of what happened to it: taught,
  settling, used unprompted, without becoming a progress bar.
- **Gathering.** While browsing, the learner pockets a few pieces into a pile
  that seeds today's session or jumps the queue, like Spotify's "Up next". It
  is a gesture, not a second queue to manage.
- **Busy items.** Their contents never show on the landing page by default.
  Their styling shows that a lot is attached, which invites interaction.
  Interacting gives a peek; clicking enters the item's room.
- **Trinkets with depth,** such as a study session around a theme, and
  **semantic zoom** into a theme that fills the view.
- **Context for bare pieces:** an anchor in the learner's interests, or a
  synthetic scene labeled as one.
- **Room entrances** that vary by day or that the learner chooses.
- **Tutor refinements** include how chats distinguish the two characters,
  the shape of the Tutor window and the tutor's language.

### Projects and scenes

A project could grow out of a conversation about a shared interest. The
conversation itself can be the point of the project.

- A long-running **root chat** could welcome the learner and explore why
  they’re learning Chinese and what they’d happily talk about.
- **Projects** could come from the learner or from tutor suggestions based
  on the root chat. A learner might cook a few Chinese dishes, pitch their
  app or talk about climbing at the gym.
- **The tutor owns a project's arc, and the partner plays its scenes**
  (tentative). The tutor frames, plans, debriefs and feeds practice. The
  partner is the investor hearing the pitch, or the friend at the gym.
- **Optional episodes** could begin with the tutor’s introduction, move to
  a scene with the partner and end with free production. The learner would
  choose when to open an episode, skip the introduction or stay in the scene.

## Principles

These are ordered by how often they decide something.

1. **Lead with the memory.** Showing a sentence the learner said well
   can feel bland or condescending. If points in progress appear on Home
   [later](#later), lead with the moment each came from.
2. **The memory is what makes it ours.** A piece with a real tie to the past
   is better than any lock-screen widget. Capture can invite a line of
   context without nagging. **Synthetic context must say so:** "a scene for
   you" is fine. Never pass an invented scene off as a real event or a
   memory from the learner’s life. Label illustrations as illustrations.
3. **Ambient isn't study.** Seeing something on Home counts as no evidence and
   never becomes a schedule (see [daily practice](MODEL.md#daily-practice)).
   Serious study happens in sessions.
4. **Themes emerge or are declared, never forced.** A single rich item is its
   own theme. Grouping starts once material builds up across sources. A
   project is a theme the learner declares.
5. **Structure is offered, never required.** It lives in the tutor's voice,
   and the learner can always step off it.
6. **Points are a means.** The aim is intuition. A point's life ends in
   *absorbed*, not *mastered*.
7. **Three loops, each with a place in the journal**
   - *companion* through Stash anything and Tutor
   - *gym* through Practice
   - *journey* through chats and History, with projects as a later possibility
8. **Voices.** Learner surfaces speak in a companion voice (warm, in the
   moment) or an instrument voice (orientation, such as today’s progress).
   The workshop voice (machinery and queues) belongs only in operator views
   such as Model activity.
9. **Words are promises; hide the mechanics.** A label must be true. Always
   show how much is left and how to leave. Design the bad day: a miss, a week
   away, a tutor that's wrong.
10. **Controls appear on selection.** Hover is only a desktop accelerator.
11. **Let repeated actions teach the flow.** After a card or two, a sentence
    explaining how Practice works tells the learner something they already
    know. Reading past it on every card becomes a chore. Use the position of
    the next action or a small progress mark to give guidance that can stay.
    Give visual cues an accessible name. Reserve helper text for an
    unfamiliar situation where a few words would help the learner decide
    what to do. Even there, a clear control may be enough.

**References.** The mood is a scrapbook that feels alive, made with craft.
- software.inc: intriguing even when it's confusing.
- MySpace: the person showing through the page.
- Typeform: for the practice session only.

The anti-model is the AWS console, where machinery is exposed as UI.

**How we work.** Design is product philosophy: it decides what to build next.
Language can run ahead of what the app can do; affordances must match it.
North-star sketches are tagged exists, cheap, or far.

## Open questions

- **Room offers.** The journal picks offers by rule. Should the tutor
  help choose them?
- **Phones.** Can someone reach yesterday’s question sooner while still
  spotting Practice? Try touch navigation separately.
- **[Later](#later) · Root chat.** How would it open for a new learner
  and for a returning one? When would the tutor suggest a project?
- **[Later](#later) · A project's first episode.** What would the frame,
  scene and free production look like? How would the tutor plan and feed
  practice? Could the frame reuse lesson-card beats?

## Prototype-stage tradeoffs

These describe the prototype now, not lasting rules.

- **Old content is fixed going forward, not backfilled.** Interactive content
  goes stale naturally, and learners keep going forward. When keeping
  historical data up to date would block an otherwise clear solution,
  accepting stale data is usually the right trade.
- **We control both the frame and the surface** while the product evolves,
  partly to keep support tractable.
- **A crowded Home is acceptable** as long as every item leads somewhere.

## Feedback awaiting the rewrite

No pending feedback.

## Decision log

Earlier entries record the decisions at the time. The Dec 28 entries
supersede the four-room grid and fixed Stash frame.

| Date | Decision | Where it came from |
| --- | --- | --- |
| 2026-11-22 | Scrapbook direction, three loops, points as means | Design consultation (Steward inbox, Nov 22) |
| 2026-11-23 | Controls appear on selection; tutor as a side sheet; picker mode | Consultation follow-up |
| 2026-11-23 | Desktop proves the model first; phone soon; shared philosophy | Consultation follow-up |
| 2026-11-24 | The conversation partner is a separate character inside the bubble, mostly unaware of the learning system | Justin, review of this document |
| 2026-11-24 | Home is a town: landmarks with today's offer; what's alive and the collection come later | Justin, design conversation |
| 2026-11-24 | No ribbon board: Home shows the growth edge, each piece leading with its memory | Justin, design conversation |
| 2026-11-24 | Themes emerge or are declared (projects), never forced | Justin, design conversation |
| 2026-11-24 | Ambient display counts as no evidence; study happens in sessions | Justin, design conversation |
| 2026-11-24 | Aim for "we craft the frame, the learner makes the surface", later; we control both for now | Justin, design conversation |
| 2026-11-24 | Typeform is a reference for the practice session only | Justin, design conversation |
| 2026-11-24 | Focus: the desktop urban plan, landmarks and projects. Defer what's alive, the growth arc, gathering, busy items and the tutor refinements | Justin, design conversation |
| 2026-11-24 | V1 Home holds nothing that doesn't lead somewhere, except one decorative touch | Justin, design conversation |
| 2026-11-25 | A long-running get-to-know-you root chat is the onboarding and the source of projects; projects can also be declared | Justin, design conversation |
| 2026-11-25 | Desktop V1: the scrapbook becomes a room behind its own landmark | Justin, design conversation |
| 2026-11-25 | Tentative: the tutor owns a project's arc and the partner plays its scenes | Justin, design conversation |
| 2026-11-25 | Structure lives in the tutor's voice; the partner may explain terms and check its understanding as a friend would; grammar and natural expression go to the tutor | Justin, design conversation |
| 2026-11-25 | V1 landmarks: Practice, Read, Talk (root chat and projects), Scrapbook, plus the capture bar | Justin, design conversation |
| 2026-11-25 | Purpose before tidiness: a crowded Home is acceptable for now; rotation over time is an option later | Justin, design conversation |
| 2026-11-25 | What the partner explains or recasts counts as shown; practice parses it asynchronously | Justin, design conversation |
| 2026-11-25 | Desktop V1 direction: the wall (urban plan C), with the small interaction ideas | Justin, canvas review |
| 2026-11-25 | The wall is Home's surface; the town is the metaphor for drilling into rooms. a small personalization gesture (such as re-pinning) is welcome but not essential | Justin, canvas review |
| 2026-11-26 | Read carries one offer and a Library door. The Library holds the reading index and reader. | Justin, Library packet |
| 2026-12-09 | Guide repeated practice with quiet, accessible cues. Reserve helper text for unfamiliar decisions. | Justin, practice feedback |
| 2026-12-12 | Adopt the plain serif look across the journal and the coloured landmark grid on Home. | Justin, desktop and phone preview review |
| 2026-12-12 | Put quick Talk conversations and the tutor in the bottom chat bar. Stream tutor replies and recover unfinished tutor actions in the background. | Justin, chat rail discussion |
| 2026-12-13 | Close quick chats immediately, even during a reply. Keep them closed if saving fails. | Justin, quick chat close request |
| 2026-12-13 | Drop the Home date and keep desktop Home on one screen, including open Stash anything flows. | Justin, Home layout request |
| 2026-12-14 | Retire the desktop wall and town plan and its build order. Home uses the same four-room grid on desktop and phone. Projects and scenes belong under Later. | Justin, framing review |
| 2026-12-14 | Reserve the layout from first draw. On desktop, keep the Stash anything frame in place at 1024 × 768 or larger. | [Home layout](browser-tests/home-grid.spec.mjs) and [first draw](browser-tests/first-draw.spec.mjs) |
| 2026-12-28 | Choose Journal first for the next desktop Home. Keep Stash above Practice and Read, followed by a simple dated History. Defer the tutor banner and phone layout. | [Home study](design/home.md), design discussion with Justin |
| 2026-12-28 | Use one scrolling Home. Stack Practice and Read on phones and keep Talk and Scrapbook beside History. | [Home layout](browser-tests/home-grid.spec.mjs), Journal first implementation brief |
| 2026-12-29 | Give Stash and History the desktop page together. Keep replies near intake, reopen through History and use resizable question windows in other rooms. Retire the Talk and Scrapbook shortcuts. Defer phone design and daily word grouping. | [Home experiments](design/home.md), discussion with Justin |
| 2026-12-29 | Keep Home and chats on the bottom bar. Place reading controls in the margin or above the passage so the learner can reach both while reading. | Justin, reading navigation trial |
| 2026-12-29 | Keep word questions in the margin, share context within a reading and retire Chat about this. | Justin, [reader trial](design/home.md#questions-in-read) |
| 2026-12-29 | Retire Saved items. Use History to revisit saves and the Library to manage readings. Keep past reflections in Talk. | Justin, Saved items removal brief |
