# Does the reminder headline work on its own?

## Expectations before sampling

Read the headlines first, with the bodies hidden. What could a learner who
forgot the encounter take away from each line? Look for a short, natural
meaning or use. A topic label, a grammar term or an instruction about where
to put a word can leave the learner guessing. A headline that has to explain
the entire example also misses the goal.

Then read each whole card. Check that the Mandarin illustrates the same
point in a situation the learner can follow, that the English stays faithful
to the cited teaching and that the learner has nothing to answer.

| Case | Headline alone | Whole card |
| --- | --- | --- |
| 汇总成 | Several things are combined into a result. | Distinguish the records being gathered from the thing made from them. |
| 抽屉 | A drawer should stay simple. | Locate an everyday object in a drawer. |
| 一…就… | One thing happens as soon as another does. | Show both actions in order with no appreciable delay. |
| 借给 and 向…借 | Make the choice between lending and borrowing clear. | Keep the same loan and both roles straight. Include 借给 and 向…借 verbatim in the body. |
| 劳驾 | Convey a polite way to get attention. | Show a small request to a stranger without making the phrase obligatory. |

The first case reconstructs the reported issue with invented records and
teaching. The controls reuse the synthetic writer inputs from
[the December 18 trial](2026-12-18-reminders.md) (`afterC3` through `afterC6`).

## Reading the headlines alone

| Before (v2) | After (v3) | What comes through |
| --- | --- | --- |
| 汇总成 names what you make from the records | 汇总成: combine records into one finished item | “Names” still makes me wonder which part does the naming. The new line gives the action and the result. “One finished item” is a little stiff. |
| In the drawer | 抽屉 = drawer | The old line could be about location. The new one gives the word and its meaning. |
| The same loan: lending or borrowing | Same loan: 借给 means lend, 向…借 means borrow | Both name the choice. The longer line earns the space by matching each expression to its side. |
| 一…就… for “as soon as” | 一…就… means “as soon as” | Both give the timing immediately. |
| 劳驾 before a small favor | 劳驾 — “Excuse me” before a small favor | Both tell me when. “Excuse me” also suggests how to get someone's attention politely. |

## Reading the whole cards

Each pair shows the generated text verbatim. Both versions end with the
same **Good reminder** and **I've got this** buttons.

### 汇总成

Before

> **汇总成 names what you make from the records**
>
> 汇总 means gathering the records together; after 成, name what you make from them. In 我们把各店的销售记录汇总成了一张表。, we combined the stores’ sales records into one table.

After

> **汇总成: combine records into one finished item**
>
> Use 汇总成 to say what you make by combining the records, and put the finished item after 成. In 我们把各店的销售记录汇总成了一张表。, we combined the stores’ sales records into a single table.

Both cards turn the stores’ sales records into one table. The example earns its place by showing what follows 成. “One” describes this table and could sound like a rule in the new headline. Both bodies have an awkward English comma after the Chinese full stop.

### 抽屉

Before

> **In the drawer**
>
> 抽屉 means “drawer.” To say the keys are in the drawer, use 抽屉里: 钥匙在抽屉里。

After

> **抽屉 = drawer**
>
> Use 在抽屉里 to say something is in the drawer. 钥匙在抽屉里。 The keys are in the drawer.

Both put the keys in the drawer. The new heading takes care of the gloss so the body goes straight to location.

### 借给 and 向…借

Before

> **The same loan: lending or borrowing**
>
> From the lender’s side, use 借给 and name who gets the book: 小林借给我一本书。 From the borrower’s side, use 向…借 and name who lends it: 我向小林借了一本书。

After

> **Same loan: 借给 means lend, 向…借 means borrow**
>
> With 借给, say who gets the book: 小林借给我一本书。 With 向…借, say who lends it: 我向小林借了一本书。

Both keep Xiaolin as the lender and the speaker as the borrower. Both include 借给 and 向…借 verbatim and show how 小林 fills the gap in 向…借.

### 一…就…

Before

> **一…就… for “as soon as”**
>
> Put what happened first after 一 and what happened right after it after 就. 我一到家就给你打了电话。 (I called you as soon as I got home.)

After

> **一…就… means “as soon as”**
>
> Put what happened first after 一 and what happened right away after 就. 我一到家就给你打了电话。 (I called you as soon as I got home.)

Both show the call immediately following the arrival home. The new body avoids the old “right after it after” tangle.

### 劳驾

Before

> **劳驾 before a small favor**
>
> Use 劳驾 like “excuse me” to get a stranger’s attention before asking for a small favor. At a train station, you can ask someone to move their bag: 劳驾，能把包挪一下吗？

After

> **劳驾 — “Excuse me” before a small favor**
>
> Use 劳驾 to get a stranger’s attention before asking for a small favor. If someone’s blocking the aisle at a movie theater, say: 劳驾，让我过一下。 (“Excuse me, could I get past?”)

Moving a bag and letting someone pass both make sense as small favors. The new example puts the request in a theater aisle.

## How the comparison ran

I ran the Journal's Agents SDK reminder writer with OpenAI `gpt-6.2-sol`
and default reasoning, starting with [v2 at 37c5f265](https://github.com/swimj/chinese-study-app/blob/37c5f26552db115d7f772b6afb6609b4ea03d996/spikes/mandarin-journal/situations/reminder.ts).
I held the selected inputs fixed and reviewed the headlines with the bodies
hidden before reading the complete cards. A second model reader
(`gpt-6.2-sol`) saw only the headlines. No journal data went into the calls.

An intermediate draft asked what the pattern lets you say. It produced
“Say what happened as soon as something else did” without 一…就… and put
the whole request situation into the 劳驾 headline. I revised the guidance
to suggest the Mandarin and a few everyday words, then ran
[the final writer](https://github.com/swimj/chinese-study-app/blob/f408fef9458be865353ca56d2a46edf656a8f046/spikes/mandarin-journal/situations/reminder.ts)
on all five cases again. The comparison above uses every first draft from
v2 and the final v3. One sample per case per prompt can't establish a rate.
These cases informed the revision, so performance on fresh cases remains open.

The [call record](2026-12-22-reminder-headlines.json) includes the intermediate
draft as `pilot`. For each case, add its `input` and the chosen version's
`instructions` to the shared `request` to recover the SDK request body.
The matching structured response is under `outputs`.
