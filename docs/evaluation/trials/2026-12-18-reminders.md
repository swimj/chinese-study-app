# Can a learner follow the reminder without its source?

## Expectations before generation

Read the headline and body together, including any intervening excerpt.
The headline should predict the point. Each example should give enough of
a situation to follow it from a cold start. Look for one useful distinction,
faithful to the teaching, with no task for the learner.

| Case | What the card should make clear |
| --- | --- |
| 从外看 | Naming who presented a change a certain way differs from describing how it looks to outsiders. A headline about looking from outside alone would mislead. |
| 在用法上有什么区别 | Asking about usage in general differs from asking which wording fits one occasion. Establish the choice and occasion if using an example. |
| 抽屉 | A simple drawer should stay simple. A short line can locate something in one. |
| 借给 and 向…借 | Show who lends and who borrows, keeping the direction clear from either side. |
| 一…就… | Show two actions in immediate succession in one intelligible situation. |
| 劳驾 | Give a small request to a stranger that makes the politeness audible. Avoid turning this into a universal rule. |

## What ran

The first two cases reconstruct the reported problems with invented encounters
and teaching. No journal record went to the model. For the old path I ran
[the comparison at a0ceac6e](https://github.com/swimj/chinese-study-app/blob/a0ceac6e9debb5dcbe63ffaaa6df76bb61ef41aa/spikes/mandarin-journal/curation-report.ts)
on a synthetic pool of six. Each case had one teaching receipt and no
saved passage or lookup to insert. The old headline joined the forms.

The first comparison declined 抽屉. I repeated the comparison with only
that question changed to report forgetting the word and request a reminder.
Only the drawer pair below uses that run. The loan draft omitted the exact
pattern 向…借, so its old body below comes from the original repair call.

I held each selected focus, forms and teaching fixed and passed them with
the corresponding question to [the new writer](https://github.com/swimj/chinese-study-app/blob/5e04d8a3b8a1183a33e9cd6cb712952750e37d82/spikes/mandarin-journal/situations/reminder.ts).
All six first drafts passed. This isolates writing from selection. It
doesn't reproduce the load of the original comparison or measure how often
either problem occurs. I reviewed the cards against the expectations above.

All calls used OpenAI `gpt-6.2-sol`. The comparison used medium reasoning
and the writers used the journal Agents SDK defaults. In the
[request templates and full structured responses](2026-12-18-reminders.json),
restore each request by adding its call's `input` to the template keyed by
`version`. Both comparison results and the rejected draft are retained.

## Complete cards

The two response buttons are the same under every card. Neither version
here has an intervening excerpt or a supplied pronunciation.

### 从外看

Before

> **从外看**
>
> 公司把涨价说成了服务升级 tells you how the company framed the increase. 从外人看来 introduces an outsider’s impression; 从外看 alone doesn’t tell you whose view it is.
>
> Good reminder · I've got this

After

> **The company’s spin or an outsider’s view?**
>
> 公司把涨价说成了服务升级 uses 把…说成… to show that the company called the price hike a service upgrade. 从外人看来，这只是涨价 gives an outsider’s take: it’s just a price hike; 从外看 alone doesn’t tell you whose view it is.
>
> Good reminder · I've got this

The new heading makes the two perspectives explicit. Both bodies identify the source. The new one completes the outsider’s thought in Mandarin, though the last clause makes it a dense card.

### 在用法上有什么区别

Before

> **在用法上有什么区别**
>
> Ask 这两个说法在用法上有什么区别？ to compare usage in general. If you’re choosing a greeting for one email, ask 哪一种更适合这封邮件？
>
> Good reminder · I've got this

After

> **General usage or a recommendation?**
>
> To compare how two greetings are generally used, ask 这两种问候语在用法上有什么区别？ To ask which greeting to use in the email you’re writing, ask 哪一种更适合这封邮件？
>
> Good reminder · I've got this

The reported abrupt jump did not recur in this small baseline. Both cards explain the email. The new one keeps the same two greetings in view for both questions.

### 抽屉

Before

> **抽屉**
>
> 抽屉 means “drawer.” To say something is in a drawer, use 在抽屉里: 剪刀在抽屉里。
>
> Good reminder · I've got this

After

> **In the drawer**
>
> 抽屉 means “drawer.” To say where the keys are, use 抽屉里: 钥匙在抽屉里。 (The keys are in the drawer.)
>
> Good reminder · I've got this

Both are clear. The new line ties the keys to the drawer, though the English translation repeats the location.

### 借给 / 向…借

Before

> **借给 / 向…借**
>
> For the same loan, the lender uses 借给 followed by the person receiving it, and the borrower uses 向…借, with the lender’s name after 向. 小林借给我一本书 (Xiaolin lent me a book) and 我向小林借了一本书 (I borrowed a book from Xiaolin) describe the same loan from opposite sides.
>
> Good reminder · I've got this

After

> **Lending with 借给, borrowing with 向…借**
>
> Use 借给 to name who gets the book: 小林借给我一本书。 (Xiaolin lent me a book.) Use 向…借 to name who lends it: 我向小林借了一本书。 (I borrowed a book from Xiaolin.)
>
> Good reminder · I've got this

The new heading labels the direction of each verb. Both versions keep the loan fixed and show both roles.

### 一…就…

Before

> **一…就…**
>
> Put the trigger after 一 and what happened right away after 就: 我一到家就给你打了电话。
>
> Good reminder · I've got this

After

> **一…就… for “as soon as”**
>
> Put what happened first after 一 and what happened right after it after 就. 我一到家就给你打了电话。 I called you as soon as I got home.
>
> Good reminder · I've got this

Both give the call a time and place. The new heading gives the meaning immediately. “What happened right after it after 就” is clumsy.

### 劳驾

Before

> **劳驾**
>
> Use 劳驾 to get someone’s attention politely before a small request: 劳驾，让我过一下。
>
> Good reminder · I've got this

After

> **劳驾: a polite “excuse me”**
>
> Start with 劳驾 to get a stranger’s attention before asking for a small favor. If someone is blocking the aisle at the supermarket, say: 劳驾，能让我过去一下吗？ (Excuse me, could I get past?)
>
> Good reminder · I've got this

The original works if you picture someone in the way. The new supermarket aisle makes the request and the relationship clear without the original bus story.

## Follow-up on the retry

The new writer had no natural rejection in the six cases. To test the
retry separately, I gave it the loan example's rejected baseline draft
and the same reason the old repair step received. I looked for a complete
card that restored 向…借 and kept the direction of the loan clear.

Rejected draft

> **借给 / 向…借**
>
> The same loan can be 小林借给我一本书 or 我向小林借了一本书. After 借给 comes the recipient; after 向 comes the lender.

The writer received “The reminder omitted the selected wording: 向…借”
in its preparation feedback. Its response is recorded as `retryC4`.

Retry

> **Lending or borrowing?**
>
> Use 借给 when the lender is the subject: 小林借给我一本书。 (Xiaolin lent me a book.) For the same loan from your side, use 向…借 with the lender after 向: 我向小林借了一本书。 (I borrowed a book from Xiaolin.)
>
> Good reminder · I've got this

The retry changed the headline as well as the body. It put both patterns
in the same loan and identified the lender in each sentence.
