# Stash anything

**Living design spec.** **Settled** records decisions agreed with Justin.
**Observed** describes the dated build. **Open** identifies proposals and
questions to explore. A section's marker applies to its examples.

Use this when designing or reviewing how a learner brings a fragment of life
into the journal and how the journal receives it. The [interface](../DESIGN.md)
places Home and Tutor in the rest of the app. The [learning model](../MODEL.md)
explains how a piece in the Scrapbook relates to what the learner practices.
The [README](../README.md) describes what learners can do today.

## What the learner brings

**Settled.** Someone can know exactly what they want and have three seconds
to do it. Someone else can have a whole evening to explore a photograph and
only a vague sense of why it interests them. The same person can do both
with the same photo.

Consider four questions independently when designing a flow. What does the
learner have? What do they want from the journal? How much attention can
they spare? How much help would they like putting a thought into words?
Use these questions to evaluate designs. Asking the learner to answer all
four would put the work of designing the interaction on them.

**Settled.** Give the learner an early point at which they can finish.
Offer structure when it helps them express something only they know.
A photo can show what a sign said. The learner can tell us which part made
their friend laugh. Either contribution can stand on its own.

### Moments to design for

**Open.** Try these cases on the same Home screen. The last few test how
well the design accommodates experiences beyond the first release.

| Moment | Where the learner might happily stop | What they might welcome next |
| --- | --- | --- |
| “There's 竟然 again. I want to learn that.” | Log the word and put the phone away. | Add the sentence where it finally clicked. |
| “I loved how she said 慢慢来，比较快.” | Keep the line intact. | Remember who said it and when. |
| “Look at this handwritten notice.” | Give the journal the photo. | Point out one line or add a memory of the place. |
| “Why did he use 才 here?” | Read a short answer beside the sentence. | Open the exchange to ask a follow-up. |
| “I got stuck explaining this to the driver.” | Describe the encounter in English. | Put what I tried beside what I meant. |
| “Someday I want to understand this song.” | Remember the song and why it matters. | Pick out the few seconds I can already follow. |
| “I don't even know what to make of this.” | Hand over a fragment in my own words. | Let the tutor help me find the question. |

One test of the design is what learners start leaving out. If the only easy
thing to keep from the notice is a vocabulary word, we lose both the rest
of the notice and the reason it mattered.

## Let the learner recognize their question

**Settled direction.** Give the journal a chance to make a reasonable guess.
Show what it understood through an acknowledgment, a specific question or
a few actions the learner can recognize and choose in one tap. Keep an open
input available. Someone who accepts the guess can leave. Someone who
disagrees should be able to redirect it, including after a direct answer.

**Trial.** Offer **Photo or screenshot**, **A word**, **A phrase or line**,
**Ask a question** and **Actually anything**. Separate words from lines so
someone can recognize the difference between learning a word and keeping a
quote. A photo can be the start of a question or the whole contribution.

### A line from a friend

**Settled direction.** With 你可真行 on screen, offer likely next steps
without requiring the learner to explain their interest in a chat first.
Familiar actions can cover the whole encounter. Leave room for an occasional
suggestion that depends on this exact line.

**Open sketch.** Try letting a choice confirm the action. Each row shows
one possibility for the repertoire. Select a few that fit the encounter.

| Choice | How to offer it | What happens on selection |
| --- | --- | --- |
| Just keep it | Fixed action | Keep the line verbatim and finish. |
| What does this mean? | Familiar question | Explain the expression in context. |
| What does 可 add here? | Reusable question with a selected span | Explain the emphasis in this line. |
| Praise or sarcasm? | A question specific to this remark | Ask what happened just before the friend said it. |
| Something else… | Open input | Keep the line in view and let the learner steer. |

Compare **Praise or sarcasm?** with **What tone does this have?** Does
naming the possibilities help the learner recognize their curiosity? Could
it plant a reading they had little reason to suspect? Keep the learner's
words distinguishable from the tutor's interpretation.

### Two reasons to check a sentence

**Open sketch.** Someone entering 我昨天有去超市 might have written it or
received it. **Check my wording** can explain how it comes across and invite
them to supply what they meant. **Check my understanding** can give them
space to try a reading before revealing a translation. Let them skip directly
to the meaning. A model's guess about authorship is insufficient evidence
to record the sentence as the learner's own production.

## A photograph can come first

**Settled direction.** A person can take a photo, bring it to the journal
and decide to investigate it at three different times. The tutor can
explain something immediately or bring it back when it becomes relevant.
Keeping the photo carries no obligation to practice.

**Open scenario.** A passerby photographs a handwritten notice in an
unexpected setting. They understand enough to wonder whether a fluent
reader would be puzzled too. Try these routes from the same photograph.

| What the learner wants | Interaction to try |
| --- | --- |
| “I might look into this someday.” | Keep the whole scene with an optional thought. Let the learner leave without formulating a question. |
| “I can't type this character.” | Point to it. Show the reading beside the handwriting so the learner can compare them. |
| “I think I know what it says.” | Let the learner offer their reading before showing the tutor's. Keep a surprising first reading available if they want to remember it. |
| “I can read it, but why would anyone put that here?” | Start with the situation. Explain what the words establish, what the scene suggests and what remains puzzling. |

**Settled direction.** Include **Help me make sense of this** in the
repertoire. Someone who wants a second opinion on the situation can choose
it without diagnosing the source of their confusion. Let the learner point
directly at a detail even when they cannot read it or name it. Pointing
alone can tell the tutor where to look.

**Open.** Try a tap for a character and a loose circle for a region. Could
someone mark a detail, keep the image and come back to that spot later?
Keep the surrounding scene available. Try this on a shop sign saying
老板去接娃，马上回来. Can someone who cares about 娃 direct attention there
after the tutor has already explained the whole sign?

**Open future activity.** Invite someone to collect a little Mandarin they
only partly understand, from a shop window, a TV subtitle or the back of a
parcel. The fun can be in spotting something worth bringing back. Later,
while puzzling over a polite request on a different sign, the learner might
welcome seeing a saved notice that seemed to stop halfway through a request.
Can they compare what each writer expected a passerby to understand?

## How much help to offer

**Settled.** Start with a small set of predictable actions and learn through
use. A decision model may suggest something specific when it helps. Offering
nothing is a successful outcome. Give that decision a time budget so the
ordinary flow works when the model is slow or unavailable.

**Open trial.** Use simple rules to pick defaults. Watch for someone
repeatedly choosing **Something else…** to ask for a familiar action that
was missing. Compare that case with a model's selection. For a line of
dialogue, try **Who said it?** against **Add context**. Does the specific
question help the learner express something only they know?

### When choices appear

**Trial.** The learner starts the check by choosing **Tutor options**.
The guide receives the text, image and selected rectangle as applicable.
The editor and **Just keep it** work independently of this check.

1. Give the guide up to 250 ms to select two familiar actions. Fall back
   to local choices by then, sooner on error. Keep those buttons steady.
2. While the check continues, draw 师 once in rows below the actions.
   Complete the seal if the answer arrives early. At 1.2 seconds leave a
   still gray dash if nothing is ready. Respect reduced motion.
3. A specific suggestion such as **Why 有去 instead of 去了?** may fill
   the reserved space while the same card is open. Ignore a late result
   once the learner edits the item, selects an action or leaves the card.
   Watch whether people who know what they want start waiting for 师.

**Open.** One short reading of the phrase might also help answer **Check my
wording**. If tapped at 600 ms, could the answer use a result arriving at
900 ms? Measure time to a useful answer and how often the work goes unused.
Preparing every answer could delay the suggestion itself. Checking someone's
interpretation still depends on what they tell us. **Just keep it** can
finish independently of the check.

## How much attention to ask for

**Settled.** A learner can give the journal something and move on. Starting
a second thought is a particularly good test of whether the first is done.

**Open.** Separate three things a learner might want to know.

| Question | Proposed experience |
| --- | --- |
| “Did the journal get it?” | Give a small, truthful receipt where the learner acted. A failed submission stays recoverable. |
| “Did the tutor have something to say?” | A brief preview in the tutor's own words can be enough. The learner decides whether to open the exchange. |
| “Does the tutor need something from me?” | Keep a real question easy to find after its preview fades. Let the learner leave it for later. |

A successful save can be the end of the interaction. A question deserves an
answer that is easy to find. For a long answer, try letting the first few
words invite a closer look. For a clarification, try keeping the question
reachable while clearing the attention cue once the learner has seen it.
An old question can remain useful for months without being news every day.

**Open.** When should the journal generate a receipt alone? The preview
experiment can tell us how it feels to receive a reply quietly. It cannot
tell us how it feels to leave a line in the Scrapbook with no conversation
created. Try both with the same line before settling the longer-term policy.

### Correcting a guess after the journal acts

**Open scenario.** Someone brings in 算了 because a friend used it to end
a disagreement. The journal explains the word and admits it to practice.
The learner already knows the word. Tomorrow, can they see the original
encounter, what the tutor understood and what entered practice? Can they
ask about the social nuance without repeating the story?

Try both “I'm also curious about the tone” and “You misunderstood me,
I already know this word.” The first adds an interest. The second may
call for changing a consequence of the original guess. Decide what a
correction can reverse if another encounter already gave the learner
a separate reason to practice 算了.

## Delivery and review

**Trial, December 2026.** Evaluate the three changes together. Each has a
separate review boundary.

1. **Routing and storage.** Explicit word saves enter word intake. Direct
   questions and guided lines go to Tutor. For a guided photo the capture
   model reads the picture before the tutor responds. Free input retains
   classification, clarification and link import. **Just keep it** saves a
   Scrapbook note and original prepared image with any selection. It ends
   with a link and creates no tutor exchange or practice decision.
2. **Home.** Start on five equal buttons. Confirm when the item is ready.
   Back restores the draft. Switching to free input carries the material
   over. An optional guide picks recognizable actions and can add one
   question. A point or rectangle identifies the interesting detail without
   cropping the image. The same text editor stays available after sending.
3. **Reception.** Preview a closed tutor's answer in its own words. Preserve
   the next draft and focus. A preview opens its own exchange. A fresh
   clarification earns a cue until Tutor opens. Outstanding questions stay
   reachable inside Tutor. Evaluate the reader and Home together on desktop
   and keep full-screen Tutor with Back on phones.

### Try the whole encounter

- Save 竟然 and start another word. Does the first reply interrupt Chinese
  composition? Open it after the second reply arrives. Can you redirect
  the tutor to a different aspect of that first encounter?
- Compare keeping 你可真行 with asking about 可. Then offer an interpretation
  of 我昨天有去超市 before seeing a translation. Try late and missing suggestions.
- Save a photo with no note, then one with a selection. Return to it from
  the receipt. Can you still see what made the detail puzzling?

**Open.** Measure guide latency and usefulness before preparing speculative
answers. Reversing a practice decision, proactively resurfacing an old photo,
collection activities and audio need separate work.

## Feedback awaiting the rewrite

## Decision log

| Date | Decision | Source |
| --- | --- | --- |
| 2026-12-13 | Design for varying intent, attention, medium and appetite for structure. Offer an early stopping point. | Justin, Home capture discussion |
| 2026-12-13 | Prefer predictable interactions where they suffice. A model may offer nothing and has a limited time to help. | Justin, feedback on adaptive interaction |
| 2026-12-13 | Allow a learner to contribute and move on. The two changes can release together. | Justin, feedback on receiving captures and release timing |
| 2026-12-13 | Offer likely interpretations as actions with an open input option when a phrase is ambiguous. | Justin, feedback on 你可真行 |
| 2026-12-13 | Aim for one-tap, phrase-specific questions alongside a quick way to keep the line and free input. | Justin, review of the 你可真行 interaction |
| 2026-12-13 | Allow custom suggestions occasionally. The journal can rely entirely on familiar choices. | Justin, discussion of generated suggestions |
| 2026-12-13 | Start with a small set of defaults and refine them through use. | Justin, discussion of sentence capture |
| 2026-12-13 | Include “Help me make sense of this” as an available action. | Justin, discussion of photo capture |
| 2026-12-13 | The tutor may bring a stashed photo back when it becomes relevant. | Justin, discussion of rediscovering photos |
| 2026-12-13 | Offer pointing as a way to indicate what caught the learner's eye in a photo. | Justin, photo capture discussion |
| 2026-12-13 | Evaluate keeping, guiding, pointing and quiet reception in the same trial. | Justin, discussion of the two packets |
