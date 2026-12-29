# Stash anything

Use this when designing or reviewing how a learner brings a fragment of life
into the journal and how the journal receives it. The [interface](../DESIGN.md)
places Home and Tutor in the rest of the app. The [learning model](../MODEL.md)
explains how a save in History relates to what the learner practices.
The [README](../README.md) describes what learners can do today.

## What the learner brings

Someone can know exactly what they want and have three seconds
to do it. Someone else can have a whole evening to explore a photograph and
only a vague sense of why it interests them. The same person can do both
with the same photo.

Consider four questions independently when designing a flow. What does the
learner have? What do they want from the journal? How much attention can
they spare? How much help would they like putting a thought into words?
Use these questions to evaluate designs. Asking the learner to answer all
four would put the work of designing the interaction on them.

Give the learner an early point at which they can finish.
Offer structure when it helps them express something only they know.
A photo can show what a sign said. The learner can tell us which part made
their friend laugh. Either contribution can stand on its own.

One test of the design is what learners start leaving out. If the only easy
thing to keep from a handwritten notice is a vocabulary word, we lose both the rest
of the notice and the reason it mattered.

## Let the learner recognize their question

Give the journal a chance to make a reasonable guess.
Show what it understood through an acknowledgment, a specific question or
a few actions the learner can recognize and choose in one tap. Keep an open
input available. Someone who accepts the guess can leave. Someone who
disagrees should be able to redirect it, including after a direct answer.

Home offers **Photo or screenshot**, **A word**, **A phrase or line**,
**Ask a question** and **Actually anything**. Separate words from lines so
someone can recognize the difference between learning a word and keeping a
quote. A photo can be the start of a question or the whole contribution.

### A word with two common readings

For 行 on its own, lead with “I took 行 (xíng) as ‘okay’. It’s a quick,
casual way to agree to a plan.” Offer **Switch to háng · trade, profession,
line of work** just below it. One tap changes the word, its example and
what practice will teach. Keep that choice available when a bare repeat
reuses the save. Ask first when the tutor has no reasonable default.

With 她在这行干了十年, explain that she has worked in this field for ten
years. A previous save for xíng is a different use. Look for háng in the
learner’s dictionary and keep the sentence with this save.

### A line from a friend

With 你可真行 on screen, offer likely next steps
without requiring the learner to explain their interest in a chat first.
Familiar actions can cover the whole encounter. Leave room for an occasional
suggestion that depends on this exact line.

A suggestion like **Praise or sarcasm?** can help the learner recognize
their curiosity, but it can also plant a reading they had little reason to
suspect. Keep the learner's words distinguishable from the tutor's interpretation.

### Two reasons to check a sentence

Someone entering 我昨天有去超市 might have written it or received it.
**Check my wording** treats it as their own writing. **Check my understanding**
lets them try a reading or choose **Show meaning** directly. A model's guess
about authorship is insufficient evidence to record the sentence as the
learner's own production. [How guided answers are recorded](architecture/tutor.md#home-capture)

## A photograph can come first

Taking a photo, saving it and deciding to investigate it can happen at
three different times. A tutor could bring it back when it becomes relevant.
Keeping the photo carries no obligation to practice.

**Help me make sense of this** lets someone ask for a second opinion
without diagnosing the source of their confusion. Let the learner point
directly at a detail even when they cannot read it or name it. Pointing
alone can tell the tutor where to look.

A [tap or drag](../public/photo-focus.js) marks a region without cropping
the scene. On a sign saying 老板去接娃，马上回来 someone can ask about 娃
and keep the whole message. **Just keep it** saves the photo and selection
in History without starting a conversation or practice.

## How much help to offer

Start with a small set of predictable actions and learn through
use. A decision model may suggest something specific when it helps. Offering
nothing is a successful outcome. Give that decision a time budget so the
ordinary flow works when the model is slow or unavailable.

For a phrase or photo, **Tutor options** starts the [guide](../public/capture-choices.js).
Give it up to 250 ms to select two familiar actions. Fall back to local
choices by then, sooner on error. Keep the buttons steady. A specific
question such as **Why 有去 instead of 去了?** can arrive later while
the same choices are open. **Just keep it** works independently of the guide.

## How much attention to ask for

A learner can give the journal something and move on. Starting
a second thought is a particularly good test of whether the first is done.

A receipt answers “Did the journal get it?” A [preview](../public/tutor-previews.js)
shows what the tutor had to say without taking focus from the next draft.
On desktop the preview sits below Stash. Opening it puts the exchange in
Stash’s place until **Done**. On a phone the exchange fills the screen. [Follow up](tutor-about.md) attaches
that subject to a message.

A clarification can remain useful for months without being news every day.
**View question** stays available beside Stash on desktop after the
preview fades. Inside the conversation use **View question** or **Next
question** to return to unanswered clarifications.
