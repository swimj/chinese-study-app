# The journal's interface

**Status: a living document.** Items are **Settled** (agreed with Justin),
**Observed** (what the build does, dated) or **Open**. Small factual fixes go
straight into the text. Bigger thinking is added, dated, under
[Feedback awaiting the rewrite](#feedback-awaiting-the-rewrite) and folded in
at the next rewrite. Decisions are added to the [log](#decision-log).

This document is for anyone shaping what the learner sees and touches: Home,
the rooms, the tutor and the conversation partner, and the phone.
[The learning model](MODEL.md) covers what is practiced and why, and
[Media on the board](MEDIA.md) covers pictures. This document links to them
rather than restating them.

## Focus now

Home offers Practice, Read, Talk and Scrapbook in a grid, with
**Stash anything** below. The bottom chat bar opens quick Talk threads
and keeps **Tutor** at the far right.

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
| **Read** | Resume a reading, open the latest visible import or bring a reading. **Library** opens the full list. |
| **Talk** | Continue the conversation shown or start talking without naming a topic. |
| **Scrapbook** | Open the collection. When a piece is available, **Revisit** goes straight to it. |

**Stash anything** offers five choices beneath the rooms. **A word**
starts word intake and **Ask a question** goes straight to the tutor.
With **A phrase or line** or **Photo or screenshot**, the learner can
keep the original or ask for help. They can point to a detail while
preserving the whole picture. **Actually anything** accepts free input,
offers optional context for Chinese text and opens import for a standalone
web link.

The [design spec](design/stash-anything.md) follows one sentence and one
photo through these decisions.
[Desktop choices](design/stash/choices.png) · [Phone choices](design/stash/choices-phone.png) ·
[Guided line](design/stash/phrase.png) · [Pointing](design/stash/photo-phone.png)

Rules for the landing page:
- **Nothing goes on Home that doesn't lead somewhere.** The one exception is
  a single, deliberate decorative touch.
- **Show what the learner can do in each room.** “Resume practice” and
  the time left to the daily target tell the learner what to expect.
- **Purpose comes before tidiness.** A crowded page where every item has a
  reason is acceptable for now. Actual use will show how things should sit.
  If crowding becomes a problem, the time dimension can help: rotating what
  is shown rather than showing everything at once.

Each room’s coloured heading sits above its offer. The four entrances
form two columns and stack when space is tight. At 1024 × 768 or larger,
Stash anything fills the space between the rooms and the chat bar. Its
frame stays fixed as the learner chooses a path, adds context, gets a
receipt or goes back. Longer flows scroll inside the frame. On narrower
or shorter screens, the page scrolls instead.

The first draw reserves the final layout, even on a slow connection.
Offers, previews, progress and chat tabs fill their places as they arrive.
A control that depends on the journal stays out of sight until it belongs there.

The small 加油 mark is Home’s one decoration. A white page, serif text,
blue links, thin form borders and solid primary buttons give the rooms a
shared appearance. The reader keeps its controls at the edges of the passage.

The [earlier desktop](design/grid-home/home-desktop.png) and
[phone](design/grid-home/home-phone.png) comparisons show the change from
the wall to the grid. They predate Stash anything and the bottom chat bar.

### Rooms

The learner steps from Home into a room. Rooms can be shaped very
differently. Each gives the learner a way back and access to the same tutor.

- **Read** opens one passage at a time. **Library** lets the learner
  [browse readings](design/library/browse.png) or import one.
- **Practice** shows one card at a time. A quiet progress mark with an
  accessible name shows how much of the [daily target](MODEL.md#daily-practice)
  the learner has reached across short visits. Reaching the mark leaves the
  next card available when there is useful work. **Wrap up** finishes open
  work and shows a session summary with **Practice again**.
  [Before the target](design/practice/before-target-phone.png) ·
  [Target met](design/practice/target-met-phone.png)

  After the last prepared exercise and its follow-ups, **Good time for a
  break** explains how the pause helps the tutor plan the next exercises.
  **Back home** is the main action. **Check again**, **Open Library** and
  today’s practice time stay in view. Home’s ticket echoes the status.
  Both surfaces distinguish exercises saved for later, preparation failure
  and a first visit with no exercises. When an exercise becomes available,
  **Continue practice** or the Home ticket starts it.

  | After Daily mix | Desktop | Phone |
  | --- | --- | --- |
  | Practice | [Break](design/practice/break-desktop.png) | [Break](design/practice/break-phone.png) |
  | Home | [Ticket](design/practice/break-home-desktop.png) | [Ticket](design/practice/break-home-phone.png) |

  A link from Tutor opens one answer with its original prompt and feedback.
  The learner can **Ask** or flag it, attach a developer note and return to
  the current practice view.

- **Scrapbook** groups pieces around readings and conversations. The
  learner can browse the table, open a piece or switch to **List** from
  the journal menu.
- **Talk** holds conversation threads. **Topic** switches threads,
  **New conversation** starts one with a title and **Reflect with tutor**
  reviews the exchange. [Projects and scenes](#projects-and-scenes) are
  ideas for later.

### Lesson sentences

The example itself introduces the expression. As soon as the sentence
appears, a bold highlight picks out the words to learn. For 把…看得太绝对,
the marks fall on **把** and **看得太绝对**, leaving the object between
them plain. In a [correction lesson](design/practice/correction-contrast-desktop.png),
only the corrected example carries the mark. If the expression is
missing, the whole example stays plain.

In a [contrast lesson](design/practice-curation.md#contrast-lessons) both
names appear immediately. Continue adds the second example below the
first. Each sentence highlights its own expression.
**I already know this** (K) stays available through the unanswered quiz.
The separate **Not worth studying** disclosure names each expression so
the learner can withdraw just one.

| Practice step | Desktop | Phone |
| --- | --- | --- |
| Both examples | [Lesson](design/practice/contrast-lesson-desktop.png) | [Lesson](design/practice/contrast-lesson-phone.png) |
| Unanswered choice | [Quiz](design/practice/contrast-quiz-desktop.png) | [Quiz](design/practice/contrast-quiz-phone.png) |

Hovering over a [word](design/practice/lesson-short-shown-desktop.png)
shows only its pinyin, even in a [highlighted expression](design/practice/lesson-desktop.png).
Moving to punctuation or away from the word hides the preview. The spaces
in the saved reading define the words. If the sentence has no unique match,
hovering over it shows the [complete reading](design/practice/lesson-fallback-shown-desktop.png).
Each line reserves space so the Chinese, translation and Continue stay still
even when the [sentence wraps](design/practice/lesson-wrapped-shown-desktop.png).

The [phone layout](design/practice/lesson-phone.png) keeps a **Pinyin**
button beside the Chinese so a tap on a word still opens lookup. On a
desktop without touch input the button appears on keyboard focus. It toggles
the whole reading, which stays open as the pointer moves. Moving focus
away closes it. Escape dismisses either the preview or the whole reading.
A sentence without a reading has no button or reserved space.

### The chat bar

**New chat** starts a Talk thread with the conversation partner without
changing the thread selected in Talk. Each quick chat has a coloured tab
and a small window. Open windows take priority on the bar, with recent
chats filling the available places. **+N** counts the folded chats and
expands to show their titles and close buttons. Opening one brings it onto
the bar. Desktop windows can sit side by side. On a phone, one tab opens
into a full-screen chat and **Back** tucks it away.

On desktop, dragging the striped upper-left corner enlarges
one chat up to 55% of the viewport width and 70% of its height. Windows
share the space available beside the tutor. Each remembers its size until
reload. **↺ Reset size** returns that chat to its standard dimensions.
[Resized chat](design/chat-rail/resized.png) · [After reset](design/chat-rail/reset.png)

The **×** on a window, tab or folded chat immediately removes it from the
bar and clears its draft. A reply in progress finishes in the background.
The journal retries quietly if it can't save the close. Once saved, the
chat closes across devices. Closing a thread with no learner messages
removes it from the journal. A thread with learner messages keeps its
history in Talk and its contributions to practice.
Continuing it in Talk leaves it off the bar. **Open in Talk** takes a chat
from its window into the room.

The rightmost tab, **师 Tutor**, opens the same tutor conversation in every
room. A reply to a Home capture can arrive while the learner is already
typing again. With Tutor closed, a [preview](design/stash/reply.png)
shows the tutor's own words for about eight seconds. Focus or hover pauses it.
Previews wait their turn. On [phones](design/stash/reply-phone.png) the
preview moves to the top if it would cover the form. Opening a preview
highlights that exchange. Reading a completed reply leaves the composer
alone. **Follow up** selects the exchange for the next message.
[About and room context](design/tutor-about.md) explains how that selection
travels with a draft and when it expires.
A fresh question marks the seal until opening. The tutor header keeps
unresolved clarification requests reachable.

On desktop, Home and Read [reserve a column](design/stash/reader-reserved.png)
on the right even when Tutor is closed. Opening Tutor leaves the rooms and
the passage in place. A [floating window](design/stash/reader-floating.png)
would cover part of the passage. On phones, Tutor fills the screen and
**Back** returns to the room.

[Desktop chat bar](design/chat-rail/desktop.png) ·
[Phone tabs](design/chat-rail/phone-tabs.png) · [Phone chat](design/chat-rail/phone-chat.png) ·
[Phone overflow](design/chat-rail/phone-overflow.png) ·
[Phone tutor](design/chat-rail/phone-tutor.png)

### Two characters: where structure lives

The split between the characters is also the split between structure and
openness, so the learner can tell which mode they're in by who is speaking.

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
  [teaching records](MODEL.md#teaching-and-follow-ups). The journal reviews
  Talk exchanges through **Reflect with tutor**.

### Phone

Phone and desktop share the same rooms, Stash choices and chat bar. The
grid stacks in narrow spaces, and phone chats open one at a time.

## Later

- **Personalization.** Learners could arrange their own content, practices
  and decorations within a shared frame.
- **Scrapbook highlights** could appear on Home alongside the rooms.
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
- **Tutor refinements** include how Talk distinguishes the two characters,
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
   you" is fine; an invented "that night you…" is not. This is the same
   truthfulness rule as for [pictures](MEDIA.md).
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
   - *journey* through Talk and the Scrapbook, with projects as a later possibility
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
- **Reading width.** How much does the reserved Tutor column cost on
  smaller laptops?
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

Earlier entries record the decisions at the time. The Dec 14 entries
supersede the November Home layout and build order.

| Date | Decision | Where it came from |
| --- | --- | --- |
| 2026-11-22 | Scrapbook direction, three loops, points as means | Design consultation (Steward inbox, Nov 22) |
| 2026-11-23 | Controls appear on selection; tutor as a side sheet; picker mode | Consultation follow-up |
| 2026-11-23 | Media: per-case ceilings under a demote-only composition policy | [MEDIA.md](MEDIA.md) |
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
