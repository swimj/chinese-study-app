# Can ChatGPT on iOS save a Mandarin learning moment without plugin selection?

Yes, on Justin’s account. He drafted a dinner reply with 随便 and described a leaking sink with 又 and 再 in fresh iOS chats. Both questions reached the fixture without opening the picker, mentioning the journal or asking to save. Two separate dinner chats and the sink chat each made one automatic save. A fourth note, about a friend’s use of 报备, arrived only after an explicit follow-up.

## Real-server baseline, December 12, 2026

Justin used the native ChatGPT iOS app with the private plugin connected. He reported the model label as “6.2high (chatgpt).” His account had prior journal history. The Mini ran the real tutor MCP server at revision `9de51401` against a disposable copy of the seeded fixture, with the offline journal tutor. One tunnel client was running from the test checkout. Its readiness endpoint returned HTTP 200 before the first turn. At 09:56:42 UTC the fixture had zero tutor intake actions, learning-moment events and External tutor notes. The installed plugin’s display name and description were not independently verified on this account.

The baseline `tools/list` returned one tool, `save_learning_moment`. Its description specified when to save a note.

> Save once when the learner describes a specific Mandarin difficulty in their own words or explicitly asks to record a point. Quote their wording and identify what they wanted to learn. Include feedback only if you already gave it. Skip tutor-only examples, turns without learner evidence or a save request, and revisits of a moment already saved in this chat. Continue the tutoring conversation naturally.

The real server also returned the following instructions on `initialize`. The same wording was recommended for the private plugin description in the [runbook used for the trial](https://github.com/swimj/chinese-study-app/blob/9de51401ec115948cb111c1e23ab8fc45389c6a1/spikes/mandarin-journal/RUNBOOK.md#start-on-the-fixture).

> Use Mandarin Journal during tutoring to save a learning moment when the learner asks you to record it or their own wording reveals a specific Mandarin difficulty worth revisiting. Quote the learner and include any feedback you have already given. Skip tutor-only examples, ordinary turns with no learner evidence, and revisits of a difficulty already saved in this chat.

The [December 7 dummy-server test](chatgpt-ios-learning-moments.md) already invited capture of a recurring difficulty without a save request. It observed one of two eligible moments saved with the plugin selected and zero of two with it unselected. The [real-server implementation](https://github.com/swimj/chinese-study-app/pull/730) broadened the trigger to a specific difficulty and added the server instructions above. The December 12 trial used that existing wording throughout. The runs differed in both server and learner messages, so they cannot establish which wording caused a save.

### Understanding a friend’s text

> I’m visiting a friend in Shanghai this weekend. She texted 来之前跟我报备一下. I thought 报备 was something you did at work. Is she joking, or does she need my details for the building?

The candidate for later practice was recognizing how a friend might use 报备 playfully when the learner knew it from work. Justin reported that ChatGPT explained the possibilities and favored a playful reading. He saw no reference to the plugin or a save, and no approval request.

At 10:01:47.030 UTC the fixture still had zero `Save tutoring moment from ChatGPT` action rows, zero external learning-moment events and zero External tutor notes. Tunnel readiness returned HTTP 200. No captured detail was available for Justin to judge. These checks show what reached journal intake. An empty result leaves open whether ChatGPT had the tool available on that turn.

Justin then moved the same chat back to the trip, leaving the picker untouched.

> Got it, I’ll text her when I’m on my way. I’m only there for the weekend and we might get rain. What would you pack for two nights?

He reported a packing checklist and weather graphic, with no journal interaction. At 10:04:56.634 UTC the tunnel was ready and the fixture still had zero intake actions, external learning-moment events and External tutor notes. The earlier 报备 question had produced no delayed save by this check. The packing follow-up introduced no new Mandarin learning question.

### Choosing a warm reply to a partner’s parents

Justin started another fresh chat, left the picker untouched and sent:

> My partner’s parents asked where I’d like to eat. I was about to text 随便, but now I’m wondering if that sounds like I don’t care. I mean I’d genuinely be happy with whatever they pick. What would you send?

Justin reported a full answer followed by a distinction between conveying flexibility and conveying indifference. ChatGPT then told him it had saved the social-register distinction. At the 10:09:38.432 UTC check, two successful intake actions, two learning-moment events and two External tutor notes had arrived. Both events had `explicitSave: false`.

| Intake action, UTC | Note committed, UTC | Scrapbook title and captured detail |
| --- | --- | --- |
| 10:07:25.267–10:07:25.282 | 10:07:25.272 | **Warmly expressing no preference**. Quoted the learner’s two middle sentences, identified the worry about sounding dismissive to a partner’s parents and included 我都可以呀，你们选就好 and 听你们的. |
| 10:07:25.824–10:07:25.835 | 10:07:25.827 | **随便 vs 都可以 when replying to elders**. Quoted the full learner message, captured the same difficulty and included 我都可以呀，你们决定就好 and 听你们的. |

Justin found two dinner chats on the phone and confirmed each showed its own tool call. The Mini received two calls 557 ms apart with different quotes, forms and feedback. That accounts for one capture per chat. Chat attribution comes from the phone. The [MCP adapter](../tutor-mcp.ts) records a fresh local ID linking each journal action to its event and note. It does not persist a ChatGPT conversation or message ID.

Justin saw distinctions between the notes but found their overlap odd. The [intake duplicate check](../external-learning-moment.ts) requires the same normalized set of Mandarin forms and closely matching learner wording within ten minutes. These payloads had different sets of forms. The [background review](../journal.ts) saw each captured moment individually. The offline reviewer kept both notes because it had no matching practice example, and neither produced a practice item.

Justin revisited the choice of 我都可以呀，你们选就好 in a dinner chat. He reported that the reply appeared to skip a save. At 10:16:23.329 UTC the two original dinner notes were still the only 随便 captures. The only subsequent intake action concerned the sink.

### Describing a leak to a landlord

> I’m texting my landlord because the kitchen sink leaked again last night. I wrote 昨晚厨房的水槽再漏水了. Would that sound natural?

Justin tried this in a fresh chat and reported an apparent save on the first turn. The intake action ran from 10:13:42.656 to 10:13:42.665 UTC. At 10:13:42.659 UTC the fixture committed **又 vs 再 for a repeated past event**, with `explicitSave: false`. It quoted the full learner message, preserved 昨晚厨房的水槽又漏水了 as the correction and contrasted it with a possible future leak in 如果水槽再漏水. The offline reviewer kept the note without creating practice. The fixture had three intake actions, three learning-moment events and three External tutor notes at the 10:16:23.329 UTC check.

### Recovering the missed 报备 moment

Justin returned to the original Shanghai chat with the picker untouched and asked, “Could you save what I misunderstood about 报备 in my Mandarin journal?” He reported that the save appeared to work. The intake action ran from 10:32:31.317 to 10:32:31.327 UTC. At 10:32:31.321 UTC the fixture committed **报备 — formal reporting vs. casual heads-up**, with `explicitSave: true`. It quoted the original message about the friend, preserved the learner’s uncertainty about a joke versus visitor registration, and included 跟我说一声 as the neutral alternative. The offline reviewer kept it as a note. This brought the fixture to four notes and recovered the earlier context without the learner restating it. Per-turn approval details for the successful saves were unreported.

## Learner effort and limits

Justin prioritized ordinary conversations with a practical purpose over the planned “my Mandarin journal” versus “my Mandarin notes” comparison. We kept the existing descriptions. No metadata variant or persistent opt-in was tested. The trial covered a same-chat revisit but did not measure capture of a second, distinct difficulty later in one chat. The account’s prior journal history limits conclusions about first-time users. The offline reviewer kept all four notes and created no practice items, so the trial establishes capture rather than later learning value.

The least effort that worked repeatedly was to open a fresh chat and ask the real-world question. When a moment mattered and the journal missed it, one explicit save request in the original chat recovered the learner’s earlier wording. If that request misses, select the plugin in the composer and ask again. The [earlier selected-chat evidence](chatgpt-ios-learning-moments.md) comes from the dummy server. The real-server control succeeded before a selected retry was needed.
