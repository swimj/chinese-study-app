# The journal's interface

**Status: a living document.** Last rewritten on Nov 25, 2026, from a design
conversation with Justin. Items are **Settled** (agreed with Justin),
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

**Build the interactive base first: the desktop's urban plan, its landmarks,
and Talk with projects.** These are the most stable parts of the product, and
using them will tell us how everything else should behave. The rest of the
vision waits in [Later](#later) until there is a solid base to attach it to.
Built too early, it would dangle. The [delivery slices](design/delivery.md) record
the first wall release and the work that can follow it.

## The vision: a town you come back to (settled)

### What opening the app should feel like

1. **"I want to do a little Chinese, but I don't know what."** The intent is
   vague, close to the urge to doom-scroll. Home offers a few options that
   are different enough from one another that one of them fits the learner's
   mood and setting.
2. **"What am I in the middle of?"** The interesting progress is the work in
   motion, not a record of what went well.
3. **"Oh, that's me."** The page shows the person who put themselves into
   it, the way a MySpace page did, even in its chaos. Today's dominant
   platforms rarely allow that.

### The town

The model is a town in a Pokémon game. Every town has a mart, a Pokémon
Center and a gym, so a player always knows how to get around. Each town also
has its own color and flair. The core places are reliable and still crafted;
what's inside them changes.

**V1 has four landmarks and a way in:**

| Landmark | Leads to | Today's offer, for example |
| --- | --- | --- |
| **Practice** | Daily practice | "2 words waiting for recall" |
| **Read** | The reader, with a separate door to the Library | The reading underway, or bringing in a new one |
| **Talk** | The root chat and projects | Pick up a project, or just talk |
| **Scrapbook** | Everything the learner has kept, as a room | What was added recently |

**Stash anything** opens below the rooms with five equal choices. A photo,
a word, a line, a question and **Actually anything** each offer an easy way
to finish. A word and a question have a direct path. For a line or photo,
keeping the original and getting help are separate choices. A learner can
point at a detail while preserving the whole picture. Free input preserves
the optional context step for Chinese text and direct link import.
The [design spec](design/stash-anything.md) follows one sentence and one
photo through these decisions.
[Desktop choices](design/stash/choices.png) · [Phone choices](design/stash/choices-phone.png) ·
[Guided line](design/stash/phrase.png) · [Pointing](design/stash/photo-phone.png)

Rules for the landing page:
- **Nothing goes on Home that doesn't lead somewhere.** The one exception is
  a single, deliberate decorative touch.
- **Every landmark carries today's offer, not a generic label.** "Pick up the
  climbing project" is alive; "Conversation" is not.
- **Purpose comes before tidiness.** A crowded page where every item has a
  reason is acceptable for now. Actual use will show how things should sit.
  If crowding becomes a problem, the time dimension can help: rotating what
  is shown rather than showing everything at once.

**Home and the rooms.** Home pairs each room’s coloured heading with its
current offer. The four entrances sit in two columns and stack when space is
tight. At 1024 × 768 or larger, Stash anything fills the space between the
rooms and the chat bar. Its frame stays fixed as the learner chooses a path,
adds context, gets a receipt or goes back. Longer flows scroll inside the
frame. On narrower or shorter screens, the page scrolls instead.

The first draw reserves the final layout, even on a slow connection.
Offers, previews, progress and chat tabs fill their places as they arrive.
A control that depends on the journal stays out of sight until it belongs there.

The small 加油 mark is Home’s one decoration. A white page, serif text,
blue links, thin form borders and solid primary buttons give the rooms a
shared appearance.
The reader keeps these controls at the edges of the passage.
[Desktop Home](design/grid-home/home-desktop.png) · [Phone Home](design/grid-home/home-phone.png)

Earlier Home sketches include [the wall](design/urban-plan-wall.png),
[the desk](design/urban-plan-desk.png), [the town](design/urban-plan-town.png)
and [one invitation](design/urban-plan-invitation.png).

### Rooms

The learner steps from Home into a room. Rooms can be shaped very
differently. Each gives the learner a way back and access to the same tutor.

- **The Library** behind Read has a browse view of the learner’s readings and a reader for one piece. Home keeps one offer and a door to browse. The [reading index](design/library/browse.png) also offers import.
- **Practice** shows one card at a time. A quiet progress mark with an
  accessible name shows how much of the [daily target](MODEL.md#daily-practice)
  the learner has reached. It reflects progress across short visits,
  including Past mistakes. Reaching the mark leaves the next card available
  when there is useful work. The learner can wrap up open work when ready to
  leave. When the tutor runs out of useful cards, **That’s enough for today**
  offers the Library and a way home. [Before the target](design/practice/before-target-phone.png)
  · [Target met](design/practice/target-met-phone.png) · [End of the day](design/practice/enough-today-phone.png)
- **The Scrapbook** is what today's Home table becomes: the collection of
  pieces, behind its own door. Later, as the town matures, highlights from it
  can surface on the main canvas.
- **Talk** holds the root chat and projects ([below](#talk-and-projects)).

### Talk and projects

The bottom chat bar lets the learner start a Talk thread wherever a question
comes up. Each conversation has a coloured tab and a small window. Open
windows take priority on the bar, with recent chats filling the available
places. **+N** counts the folded chats and expands to show their titles and
close buttons. Opening one brings it onto the bar. Desktop windows can sit
side by side while Talk keeps its own place. On a phone, one tab opens into
a full-screen chat and **Back** tucks it away.

In the desktop experiment, dragging the striped upper-left corner enlarges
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

The rightmost tab belongs to the tutor. A reply to a Home capture can
arrive while the learner is already typing again. With Tutor closed, a
[preview](design/stash/reply.png) shows the tutor's own words for about
eight seconds. Focus or hover pauses it. Previews wait their turn. On
[phones](design/stash/reply-phone.png) the preview moves to the top if it
would cover the form. Deliberately opening a preview finds that exchange.
A fresh question marks the seal until opening. The tutor header keeps
unresolved clarification requests reachable.

**Desktop trial, December 2026.** Keep the right column reserved on Home
and in Read. With the [tall floating window](design/stash/reader-floating.png),
the right end of the opening paragraph in 散场以后 disappears behind Tutor.
The [reserved column](design/stash/reader-reserved.png) keeps the sentence
and explanation visible together without moving the line. This leaves space
on the right when Tutor is closed. Check the cost in reading width on smaller
laptops. Phones keep full-screen Tutor and Back.

[Desktop chat bar](design/chat-rail/desktop.png) ·
[Phone tabs](design/chat-rail/phone-tabs.png) · [Phone chat](design/chat-rail/phone-chat.png) ·
[Phone overflow](design/chat-rail/phone-overflow.png) ·
[Phone tutor](design/chat-rail/phone-tutor.png)

A conversation on its own is not interesting; there are endless chatbots.
What it is about is what matters. Many conversations are projects without a
deliverable: talking builds a shared understanding of something. Projects
mostly failed in general chat apps because people's threads are random. Here,
every thread shares one goal, getting better at the language, so a project is
a natural question rather than an organizing chore.

- **The root chat** is a long-running, get-to-know-you conversation: "you
  learn here by being yourself; tell me what you're into, why Chinese, what
  you'd happily talk about." It is the onboarding and the place to just talk.
- **Projects emerge from it, or the learner declares them:** cook a few
  Chinese dishes, pitch their software app, talk about climbing movement at
  the gym. The tutor suggests projects from the root chat, right away or
  over time.
- **The tutor owns a project's arc, and the partner plays its scenes**
  (tentative). The tutor frames, plans, debriefs and feeds practice. The
  partner is the investor hearing the pitch, or the friend at the gym.
- **An episode is structure that's offered, not required.** Entering a
  project can open a short episode: the tutor's frame (perhaps interactive
  content or slides), a scene with the partner, and free production as the
  last beat. The learner can skip the frame or stay in the scene. Start with
  episodes the learner opens; a daily schedule would turn a project into a
  course.

### Two characters: where structure lives

The split between the characters is also the split between structure and
openness, so the learner can tell which mode they're in by who is speaking.

- **The tutor** is the structure: framing, beats, explanation, debrief,
  practice. It is a companion with a long-running shared context, shown as a
  side sheet. It may open the door to a scene and debrief after it, but it
  never plays a scene.
- **The partner** is the openness. It is inside the bubble with the learner
  and mostly unaware that it is part of a learning system. It never takes a
  teacher's stance, but it does what a friend would:
  - **explains a term when asked,** or when the conversation needs it, the
    way a native-speaker friend explains climbing vocabulary at the gym;
  - **checks its understanding** when the learner is unclear. Confirming
    ("you mean …?") naturally recasts the idea in a more natural way. If the
    guess is wrong, asking for clarification is what a friend would do.
  
  Grammar patterns and natural expression belong to the tutor. What the
  partner explains or recasts counts as shown, so practice can follow it
  ([MODEL principle 5](MODEL.md#principles)).

### Who shapes the page

The ideal is that **we craft the frame and the learner makes the surface:**
learners arrange their own desk of content, practices and toys inside a frame
that stays coherent, moving the product toward a platform. For now, we control
both, partly so support stays tractable.

### Phone

Phone and desktop may differ in layout and use patterns, but the feel,
philosophy and rules are shared. The phone is likely a street of shopfronts
built from the same small set of landmarks, with no bulletins on the landing
page. A town that only works with everything visible at once leans on screen
size rather than structure.

## Later

These parts of the vision are valuable in a mature app, but they wait for the
base.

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
- **Landmarks that come and go** by day, or that the learner chooses.
- **Tutor refinements:** how Conversation shows two characters, the tutor
  sheet's shape, and the tutor's language.

## Principles

These are ordered by how often they decide something.

1. **Home shows the growth edge, framed by memory. It is not a ribbon
   board.** [Production is the product](MODEL.md#principles), but that
   describes what the learner *does*, not what Home *displays*. Showing a
   sentence the learner said well feels bland or condescending. Corrections
   and points still in progress belong on Home, but each leads with the moment
   it came from, not with the error.
2. **The memory is what makes it ours.** A piece with a real tie to the past
   is better than any lock-screen widget. Capture can invite a line of
   context without nagging. **Synthetic context must say so:** "a scene for
   you" is fine; an invented "that night you…" is not. This is the same
   truthfulness rule as for [pictures](MEDIA.md).
3. **Ambient isn't study.** Seeing something on Home counts as no evidence and
   never becomes a schedule ([MODEL principles 2 and 4](MODEL.md#principles)).
   Serious study happens in sessions.
4. **Themes emerge or are declared, never forced.** A single rich item is its
   own theme. Grouping starts once material builds up across sources. A
   project is a theme the learner declares.
5. **Structure is offered, never required.** It lives in the tutor's voice,
   and the learner can always step off it.
6. **Points are a means.** The aim is intuition. A point's life ends in
   *absorbed*, not *mastered*.
7. **Three loops, each with a place in the town:**
   - *companion*: the capture bar and the tutor;
   - *gym*: Practice;
   - *journey*: Talk, projects and the Scrapbook.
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
- Pokémon towns: reliable landmarks, each with local flair.
- Typeform: for the practice session only.

The anti-model is the AWS console, where machinery is exposed as UI.

**How we work.** Design is product philosophy: it decides what to build next.
Language can run ahead of what the app can do; affordances must match it.
North-star sketches are tagged exists, cheap, or far.

## Where the build is (observed Nov 24, 2026)

This snapshot predates daily practice. It was observed on the fixture and on
a copy of Justin’s dogfooded journal.

**Works:**
- **Read** is full-bleed paper with a small way back and a tucked-away tutor.
- **Practice** opens with a scene in large type and shows how much is left.
- **Home's today card** offers one next step. It is the seed of a landmark
  offer.
- **The scrapbook table** has the right materials for the Scrapbook room:
  paper cards, the tutor's quiet 师 mark, credited picture clippings, and
  Loose ends.
- **Conversation** already produces real language: long turns in Chinese
  about things the learner cares about.

**Gaps against the focus:**
- **There is no town.** Home is the scrapbook table, with the today card as
  the only landmark.
- **Practice and Conversation are the old house.** They use a masthead, a
  large H1 and `<select>` controls ("Session: Daily mix", "Topic"). "Daily
  mix" names a mode, but modes are
  [dropped](MODEL.md#what-the-hosted-app-contributes) as a learner-facing
  concept.
- **Talk has topics, not a root chat or projects.**
- **The phone layout is broken.** Clusters run off the edge and the capture
  bar covers content.

## Open questions

**Focus:**
1. **The desktop urban plan.** How do the four landmarks and the capture bar
   sit together? What makes each landmark crafted rather than a button, and
   where does the one decorative touch go?
2. **Landmark offers.** Which offer does each landmark carry, and who chooses
   it: rules, the tutor, or both?
3. **The root chat.** How does it open for a new learner and for a returning
   one? When and how does the tutor suggest a project from it?
4. **A project's first episode.** What do the frame, scene and free
   production look like? How does the tutor plan, and how does a project
   feed practice? Can the frame reuse the lesson-card beats?
**Later:** see [Later](#later). Desktop Home's eventual composition with the
Scrapbook's highlights also waits there.

## Prototype-stage tradeoffs

These describe the prototype now, not lasting rules.

- **Old content is fixed going forward, not backfilled.** Interactive content
  goes stale naturally, and learners keep going forward. When keeping
  historical data up to date would block an otherwise clear solution,
  accepting stale data is usually the right trade.
- **We control both the frame and the surface** while the product's dynamics
  are still being found.
- **A crowded Home is acceptable** as long as every item leads somewhere.

## Feedback awaiting the rewrite

- *(Nov 25)* **Urban plans sketched** on the design canvas (page "Urban
  plans"): A the desk, B the town, C the wall, D one invitation, plus small
  interaction ideas. **Justin chose C, the wall,** and supports all the small
  ideas: doors not links, peek on focus, time-of-day light, capture showing
  where it went, visible characters, fresh and stale offers, a keyboard town,
  and rotation instead of a carousel.
- *(Nov 25)* **Why the wall wins (Justin).**
  - **Physical things are the core.** Each landmark is a distinct object, and
    the input itself becomes an object on the board (the notepad slip).
    It has the town's visual variety but fits this app better.
  - **The metaphors split.** The open board is Home's surface. The town
    stays the metaphor for drilling in, from the main page into specific
    worlds. "Doors, not links" fits this split.
  - **Crookedness and handwriting are fine for now.** Crookedness could get
    old. The handwriting font could be better but isn't a problem.
  - **It suggests personalization without supporting it yet.** The board
    and the crookedness read as personalizable even though they're not
    "my wall" today. That is language running ahead of capability, which is
    allowed. Real personalization, such as learner stickers, can come with
    traction.
  - **The material** (cork, warmth) works. **The sticker** is cheesy but
    cute, and it is the one decoration.
  - **A small real gesture would be welcome but isn't essential:** for
    example, the learner can drag a pinned thing to re-pin it, and it stays
    where they put it. It makes the ownership feeling honest.
    Re-pinning works only after the learner picks the thing up (select,
    then drag), so a stray drag while panning never rearranges the wall.
    This follows "controls appear on selection".

## Decision log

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
