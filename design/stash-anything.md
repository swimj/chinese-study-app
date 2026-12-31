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

A picture can be enough to start. Someone at a market might know exactly
what they want to ask. Someone walking past a shop window might simply
want to keep the scene. Leave **Anything to add?** optional. Keep the
picture in place while saving and let a small ellipsis on the chosen
button carry a longer wait.

- **Explore this** saves the picture and opens a short, specific observation
  from the tutor in Stash’s place. **Done** works even while the tutor is
  thinking. There is no unread conversation to clear.
- **Come back to this** saves the picture, acknowledges it with a History
  link and leaves Stash free. The tutor looks in the background. On a
  later visit, [History](home.md#history) can offer the same exploration.
- **Learn … with this photo** is a choice inside a word in a reply. The
  learner sees the reading, meaning and example first. Learning keeps
  the picture and the mark on that turn with the particular word save.
  **Unlink** removes that association and keeps both originals.

**Starting from what is visible.** On a sign saying 老板去接娃，马上回来,
explain that the shopkeeper has gone to pick up their child. A possible
follow-up is “When would I say 娃 instead of 孩子?” For a scene with no
Chinese, try “There’s a red coat in the shop window. That kind of display
window is called a 橱窗.” A pink fruit can be 火龙果 even if the color of
the flesh is unknown. If a wine label is unreadable, say so and offer
这是什么葡萄品种？ rather than guessing the variety. Omit the word or
the suggested question whenever it would be a stretch.

**Following up.** The pencil temporarily expands one picture. A
[tap or drag](../public/photo-focus.js) circles a detail and returns to
the composer. Send the mark by itself or with a question. Each mark is
part of its own message. The original stays intact. A chat icon or Escape
cancels an edit. The image and notes can be reopened together in History.

**Decisions from the photo session.** We tried an up-front choice of
talking, learning a word or keeping the picture, then a tutor-led route
in the actual Stash space. The first asked people to choose a learning
goal too soon. A passive save left no reason for the picture to return.
We also tried an extra picture below the conversation, freehand drawing
and a return below Stash. The single-image editor makes the target easier
to see. History gives the return a home even after several saves. Keep
the invitation to collect in the first Stash choice and the learner’s own
returning pictures. Skip reminders, collection targets and a gallery.

### How a photo could return in Daily mix

These are follow-ups for the existing review channel. No photo changes
which cards are dealt, how an answer is judged or when a word comes due.

1. **Lesson or review.** When Daily mix is already teaching 橱窗, put the
   learner’s shop window beside the explanation. For review, show it after
   reveal alongside the example. Resolve the selected word save and
   check the link still exists before fetching the image. Fall back to
   the ordinary text when the image is unavailable or has been unlinked.
2. **Production recall.** For a due 火龙果, show the marked fruit and ask
   “这个水果叫什么？” A sign that spells out the answer belongs on the
   reveal side. Try several visually similar fruits and check whether a
   second reasonable answer would require changes to grading before
   shipping a prompt.
3. **Open description.** Revisit a familiar street scene with “你在这张照片里
   看到了什么？” when open practice returns. Keep the learner’s description
   separate from the photographed words. Multiple marks in one message
   and attaching a photo starting from an existing word are also open.

## How much help to offer

Start with a small set of predictable actions and learn through
use. A decision model may suggest something specific when it helps. Offering
nothing is a successful outcome. Give that decision a time budget so the
ordinary flow works when the model is slow or unavailable.

For a phrase, **Tutor options** starts the [guide](../public/capture-choices.js).
Give it up to 250 ms to select two familiar actions. Fall back to local
choices by then, sooner on error. Keep the buttons steady. A specific
question such as **Why 有去 instead of 去了?** can arrive later while
the same choices are open. **Just keep it** works independently of the guide.

## How much attention to ask for

A quick save goes directly to the result. Keep the text, optional context,
picture and chosen controls where they are until the journal confirms the
submission. Lock the entry during the wait. The learner can leave Home
and return without interrupting it.

After 220 ms, the chosen action shows three dots and pulses between blue
and navy. With reduced motion it stays blue. Announce the wait once.
An attachment in **Actually anything** shares one cue across upload and
save. **Photo or screenshot** keeps its own small ellipsis.

If an upload fails or the journal hasn't confirmed the submission, keep
the entry and offer **Retry** beside it. Retry checks the same submission
even after a reload. If the journal rejects the entry, let the learner
edit it and send again.

### Keep stashing

Once the wait is noticeable and the entry has been sent, offer **Keep
stashing** in the navigation row. Leave the submitted entry in place
until the learner chooses it or the result arrives.

**Keep stashing** returns focus to the five choices. The learner can send
another entry straight away. Each time they choose **Keep stashing**, move
that entry to the top of History while it waits. When the tutor answers,
show the answer with its question in History. The learner can reopen it
there to reply. Leave a link ready for **Import reading** and a picture
ready to explore there too. Keep the current draft, cursor and scroll
position steady. Skip the receipt and preview by Stash for these entries.

On reload, restore the current draft, including its photo, in the same
tab. Check each outstanding submission against the journal before showing
**Retry**. A missing receipt never sends the entry automatically.

Shade the History row pale green when a result arrives. Clear the shade
when the learner opens the row or after four hours, including across a
reload in the same tab. Opening a day's words clears the shade for the
whole group. A later result can highlight it again.

Keep an unconfirmed entry at the top of History as **Not saved** with its
text, context and photo. **Retry** checks the same submission, even after
a reload. **Edit** opens the text in that row so a newer draft stays in
Stash. Sending a change starts a new submission.

### When the learner waits

A receipt answers “Did the journal get it?” A [preview](../public/tutor-previews.js)
shows what the tutor had to say without taking focus from the next draft.
On desktop the preview sits below Stash. If it expires during the next
save, keep it in place until the wait ends so the rooms below stay still.
Opening the preview puts the exchange in
Stash’s place until **Done**. On a phone the exchange fills the screen. [Follow up](tutor-about.md) attaches
that subject to a message.

A clarification can remain useful for months without being news every day.
**View question** stays available beside Stash on desktop after the
preview fades. Inside the conversation use **View question** or **Next
question** to return to unanswered clarifications.
