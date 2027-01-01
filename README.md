# Mandarin Journal

The [hosted Mandarin Journal](hosted/README.md) runs on Railway with PostgreSQL 17 and invitation-only sign-in. Justin and invited learners save material, ask questions, chat, read and practise Mandarin. [Home](design/home.md) brings new material and the learner’s History together.

For deployment and operator access see the [hosted runbook](hosted/RUNBOOK.md). For isolated measurements see [Singapore experiments](experiments/README.md). For a one-time transfer see [Import](hosted/IMPORT.md).

Develop and test with this checkout’s local SQLite fixture. It runs the same screens and learning rules on a week of made-up activity. Start with [setup](#run) and [checks](#checks). See the [local runbook](RUNBOOK.md) for diagnostics and [AGENTS.md](AGENTS.md) for contributor guidance.

The retired React and Express study app, Fly configuration, prompts and [documentation](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/docs/README.md) are preserved at [hosted-study-final](https://github.com/swimj/chinese-study-app/tree/hosted-study-final). The [trial records](docs/evaluation/trials/) include work on both apps.

The [project context named in AGENTS.md](AGENTS.md#project-context) holds the product vision and principles. [The learning model](MODEL.md) explains the journal's records, practice rules and grading. [The journal's interface](DESIGN.md) records the design direction, current observations and open questions for what the learner sees.

Follow the [journal architecture walkthrough](ARCHITECTURE.md) from a lookup, capture or tutor turn to its stored evidence and the practice it can produce.

The [curation design](design/practice-curation.md) explains how the tutor compares opportunities, prepares Daily mix and records its choices. Trace [an encounter to a practice card](design/architecture/practice.md) for the code behind admission, eligibility and serving.

The [Stash anything design spec](design/stash-anything.md) explores Home capture and how Tutor replies reach the learner.

## Run

Run commands from the repository root. Use Node 24.13 or newer and Python 3. If this checkout still has the retired app’s `.env`, move it somewhere private first. The Journal reads `.env` at the repository root. Check that neither the shell nor `.env` overrides `JOURNAL_PROFILE` or `JOURNAL_DB`. Install the dependencies and fetch the default segmentation lexicon and word catalog before starting the fixture.

```sh
npm ci
python3 language-assets/tools/fetch_release.py v1
npm start
```

Open the address printed at startup (**http://127.0.0.1:4320** for the default fixture). With no `OPENAI_API_KEY` or with `JOURNAL_DEMO=1`, the server uses short scripted examples. Open **Library** to see **Demo tutor** in the footer. The scripted tutor has examples for birdwatching, 只 and 只是, 透透气, and getting distracted at the library.

To test with live model calls, supply `OPENAI_API_KEY` in the environment. Plain `npm start` reads only `.env`. Tutor mode is independent of storage, so you can test the real tutor on the fixture. The Tutor defaults to `gpt-6.2-sol` (`JOURNAL_MODEL`). Chats default to `gpt-6.1-terra` (`JOURNAL_CHAT_MODEL`). [Switch chat or contextual lookups independently](RUNBOOK.md#switch-contextual-lookups-or-casual-chat). Teaching a new word, a contrast or a noticed correction uses `gpt-6-luna` with high reasoning effort, as the retired study app’s introductions did. Set `JOURNAL_TEACH_MODEL` to change that alone. A learner action can send its text, a Home screenshot, its source passage or exercise, and relevant journal history to the model. In live tutor mode a startup check can send journal evidence to the tutor before the learner opens Practice if supply is low, a request is waiting or a scheduled review needs a writer.

Run the [checks](#checks) in another terminal. For an explicitly offline start, use the [fixture command](RUNBOOK.md#where-journals-live).

## Leave developer feedback

On the hosted Journal, the operator can leave notes in their own journal. Shape Manipulator collects them on a schedule with screen context and optional screenshots. See the [hosted collection steps](hosted/RUNBOOK.md#collect-developer-notes-on-the-mini). On desktop, click **Dev** on the left edge or press **Ctrl+Shift+Y**. **Enter** waits for a server receipt. **Escape** discards the open draft. The Journal keeps developer notes out of tutor conversations and model calls.

To try the editor on the fixture, start with `JOURNAL_DEV_NOTES=1 npm start` and reload. **Enter** saves on this device and returns to the previous control. The browser retries uploads in the background and when you reopen the same journal with developer mode enabled. Anyone with access to the fixture can read its notes and screenshots while this mode is on.

## Bring a moment from another tutor

For hosted study, [connect the Mini to the hosted Journal](hosted/RUNBOOK.md#connect-chatgpt-from-the-mini) and leave the local app stopped.

Select the Mandarin Journal plugin in a ChatGPT chat about anything. ChatGPT can keep saving learning points throughout the conversation. Many replies need no save. Usually it saves at most one point per reply, but it can save more when several stand out. Wondering whether 王中王 can refer to a whole category of products counts. So does a slip in your Chinese that neither of you stops to discuss. A new word in ChatGPT’s reply alone doesn’t count. Many chats leave no notes. If a point matters, ask “please record this in my Mandarin journal.”

Each save sends a short quote from you, the learning point, its title, relevant expressions, whether you asked to save it and any feedback already given. Look for **External tutor · ChatGPT** in History.

Open the note in Home’s History to see where the journal tutor sent each learning point and why. A word or expression goes through word intake and admission. A slip such as 昨天再下雨了 can lead to a correction lesson on 又 and a later typed recall. A broader difficulty can stay in the note as evidence for the tutor. One note can take several routes, and a cultural association or personal memory can stay in History on its own. In Practice, **Original tutor note** opens the saved note over the card or earlier answer. Press **Escape** or choose **Close** to resume. The same link in Tutor or beside a saved word opens the original in History.

The capture receipt confirms that the note is saved. Review runs in the background and resumes when the journal reopens. If it fails, choose **Retry note review** on the note. For an individual word, use **Retry word intake** or **Reply to tutor** if a question is waiting. Repeated calls for the same moment within ten minutes keep one note. The [tutor MCP setup](RUNBOOK.md#bring-a-learning-moment-from-chatgpt) includes examples to try on the fixture.

## Home

Start with **Stash anything**. Below it, **Practice** lets you start or resume Daily mix and **Read** offers a reading or a way to import one.

[**History**](design/home.md#history) appears beside Stash. On a phone it follows Read. Open a reading to see what you saved there. **Continue reading** resumes at your bookmark. **Open passage** takes you to the selection and Back returns to the same place in History. Short expressions also appear with the day’s words, alongside their sources, examples and translations.

Open a line, photo or ChatGPT note to see the original. Choose **Read in full** for long text. **Earlier entries** shows another 15 rows. If any saves have no date, **Undated saves** opens a separate list below the same History heading.

**Stash anything** offers five choices. Back or Escape returns a step. Switch to **Actually anything** to keep writing freely. Text stays available when you return, and **Use draft** restores a displaced draft.

- **A word** takes Chinese characters and optional context. **Save word** gets an explanation. Try 行 on its own. If the tutor takes xíng, “okay”, choose **Switch to háng** for a line of work. You can also switch from the expanded word in History. When there’s no good guess, the tutor asks first.
- **A phrase or line** keeps a quote intact.
- **Ask a question** goes straight to the tutor.
- **Photo or screenshot** opens the picker. You can also paste or drop an image. Add a note if you like. **Explore this** opens the tutor’s response. **Come back to this** saves the picture in History for the tutor to look at in the background. On a later visit, open it at the top of History or dismiss it to keep it in date order.

  In Explore, use the pencil to circle a detail. Tap or drag, or use arrows to move, Shift and arrows to resize and Enter to attach. Send the mark alone or with a follow-up. Open a word in the reply and choose **Learn … with this photo** to see the picture with the word in History. **Done** returns to Stash.
- **Actually anything** accepts text, a link or a screenshot. Enter on Chinese text offers a place for context. Enter again sends it. A standalone web link opens reading import.

For a line, **Just keep it** saves the original and gives you a link to its row in History. **Tutor options** sends the line to the guide for suggestions. Pick a question or choose **Something else…** to write your own. Try 你可真行 and 我昨天有去超市 on the offline fixture.

The **Read** row on Home shows a percentage and a slim progress bar for the most recently visited unfinished reading. Choose **Continue reading** to resume at the bookmarked paragraph. With no unfinished bookmark, the row offers the most recent visible import. If neither is available, **Bring a reading** opens reading import. A bare `#read` link makes the same choice. Each tab keeps its reading’s ID in the URL. The tutor can see the titles and opening excerpts of the three readings you visited most recently. Practice can draw on these excerpts as well as the passages you bookmarked.

The blue tip shows how far you moved your bookmark in the latest sitting. A three-hour break from that reading starts a new sitting. Earlier progress stays grey. The blue begins to fade after 12 hours without a visit and is fully grey after 24.

Choose **Library** beside Read on Home. **Up next** shows up to five readings. **All** shows the full active list in the same order. Unfinished bookmarks come first, most recently visited first, then readings you haven’t started and finally finished ones, newest additions first in each group. **In progress · N%** and the Home bar measure the share of non-whitespace characters through the end of your bookmarked paragraph. Open a title to read from your bookmark or the beginning. In Read, **Library** returns to the list. **Home** stays at the left of the bottom bar in every room.

Check one or more titles, then choose **Archive** to set them aside. With a keyboard, press Space to select and Enter to reach the actions. Open **Archived** to read or restore them, most recently archived first. They stay in History with their notes and drop out of Home’s reading offer. **Delete** also hides each reading’s own History row after confirmation. Your daily words, passage links and practice stay intact. Nothing is erased. **Import reading** works even in an empty Library. Importing the same address, pasted article, PDF or Chrome capture again brings the matching reading back with its bookmark and notes.

Choose **New chat** on the bottom bar to start a conversation from any room. Your first message gives the thread its title. Click its tab to tuck it away or pick it up again. Several chats can stay open on desktop. On a phone, one fills the screen and **Back** returns to the room. The bar keeps the focused chat and recent chats at hand. Choose **+N** to open or close an older chat.

After five quiet minutes in a chat, the Journal privately checks your new Mandarin for clear slips and expressions you reached for. You can keep chatting. If Daily mix picks a point, it shows your words and teaches the expression before asking you to recall it.

On desktop, drag the striped upper-left corner up or left to give a chat more room. Each chat keeps its size when you tuck it away, until you reload the page. Choose **↺ Reset size** in the header to return to the standard size.

Use the **×** on a tab or in its window to close the chat. If you have never sent a message, closing removes the empty thread. Once you have sent a message, closing hides the chat from the bar across your devices. Its messages stay available for practice.

Choose **Resume chat** in Home’s History to return to that exchange. The **chats** link below History lists chats with undated messages. Opening a closed chat puts it back on the bar across your devices. Links from saved words and notes mark the original message in its window.

If another device closes an empty chat while you are writing, **Resume draft** lets you carry your unsent text into a new chat.

On desktop Home a reply appears briefly under Stash. Keep typing or open the preview to read the reply. **Reopen question** in History brings the exchange back to that same spot. **Done** returns you to Stash. Use **View question** or **Next question** to revisit outstanding clarifications.

In other rooms **Ask** opens a resizable chat by the bottom bar. Your draft comes along as you change rooms. In Read, the passage stays centred above the open window. On phones the question fills the screen and **Back** returns to the page.

**Follow up** and **Ask** in Tutor or on a practice card attach a subject to your next Tutor message. The **About** bar disappears when you send. You can keep talking or choose another subject. Use **×** to remove the selection and keep your draft. When you open a linked answer, Tutor gets the answer and feedback on screen as room context.

Keyboard users can reach the room controls with **Jump to room tools** at the start of the room or the browser’s access key for **J**.

Reading controls stay in the left margin or above the passage on smaller screens. **Set bookmark** saves the paragraph at your current scroll position. **Go to bookmark** returns there. The bookmark also advances automatically as you scroll further. To resume at an earlier paragraph, scroll back and choose **Set bookmark**. Reaching the last paragraph marks the reading finished, including when you open a one-paragraph reading. It stays finished when you reread it or move its bookmark.

When you open a reading from Home or Library, reloading takes you to your latest bookmark. A link to a passage or margin note keeps opening there on reload until you read past your bookmark or save a new one with **Set bookmark**.

You can answer a practice card as soon as you return from Read. The journal saves your place in the background and retries after a connection failure, even if you reload the same tab with session storage enabled. When you choose **Set bookmark**, look for **Bookmark set** or use **Retry** if the connection fails.

## Try a learner journey

Multiline drafts grow as you write, then scroll inside the field. In conversations and questions, press **Enter** to send or **Shift+Enter** to start a new line. When choosing a Chinese IME candidate, Enter confirms the candidate.

Chats, questions and margin notes show your submitted words immediately and leave room to draft a follow-up. In live conversations, the partner’s and tutor’s replies appear as they are written. For an ordinary tutor question, the journal records the tutor’s decision to save material or prepare practice and retries unfinished work in the background. You can close a margin question and reopen its marker while the tutor works. If a reply is interrupted, **Retry** recovers the same turn and keeps your next draft.

1. Choose **New chat** and describe putting out seeds or waiting to see the birds. Close the chat and find the exchange in Home’s History. Choose **Resume chat** and send another message.
2. Ask the tutor for practice with 只 and 只是. Later, ask whether an exercise is ready. Once it is, open Practice and answer. Choose **Ask** beside the feedback to discuss your answer.
3. Open **河边的报刊亭** from the Library and tap 刊 in the opening paragraph. The reader underlines 报刊亭 and shows its pronunciation and meaning there. Tap 刊 in the gloss to inspect the character. Return to **Library**, choose **散场以后** and try 听着听着 for an example of repeated action. Tap any Han character in a built-in or imported passage for a lookup. In Read and Practice, the decision model checks cards from the word catalog against the sentence containing the lookup, with the matched word or selected text marked inline, for example `**报刊亭**`. A selection spanning a sentence boundary uses the whole passage. In seed mode, a clear CC-CEDICT gloss can also receive this check. Explain in context (`LOOKUP_CONTEXT_MODEL`, default `gpt-6.1-terra`) receives the full passage to explain unresolved lookups. The offline demo includes six passage-specific examples. Use **Check in context** for a second look at a quick answer and **Something seems off** to flag a contextual answer. Keyboard users can Tab to a lookup and press Enter. Selecting text offers **Save**, **Save with note**, **Ask** and **Look up** for the exact quote, including across paragraphs. **Save** keeps the occurrence in the journal. Choose **Save with note** to attach a thought such as “practice the way these two clauses fit together.” The note and its passage are available to the tutor when generating later practice. Saved passages share one bookmark in each paragraph. Reopen it to read or add a note. **Ask** opens a margin conversation where you can ask the tutor or leave a note. The progress line beneath **Library** follows the text as you scroll. Reopening the story resumes at its bookmark.
4. Bring in a public article with **Import reading** in the Library, or paste a URL into **Actually anything** on Home and choose **Import reading**. The importer checks the extracted text for verification, sign-in and error notices before saving it. For ambiguous pages in live mode, one text-only decision call receives a bounded excerpt. Set `JOURNAL_IMPORT_MODEL` to override its default, `gpt-5.4-mini`. When the judge flags the text or cannot decide, the reader previews the result for confirmation. If a source asks for verification, choose **Paste article text** to import a copy with its original URL. The offline demo uses the same preview without making a model call. You can mark it, resume it and discuss it like a built-in reading. Choose **Ask** on a word for a reply in the margin. The marker reopens that discussion. Use **All questions** there or **Ask** on the bottom bar for the reading’s conversation. You can ask a broader question without selecting anything.
   The [Chrome extension](RUNBOOK.md#send-a-reading-from-chrome) can import the page as it appears on your laptop, or just the selected passage. It opens the saved reading in its own tab.
   To bring in a PDF, choose **Upload PDF** in the Home import panel. The browser extracts selectable text and saves it as a reading. The file itself stays in your browser. Image-only scans need OCR first. The prototype accepts files up to 20 MiB and 300 pages, with up to 120,000 characters across 2,000 extracted paragraphs.
5. Choose **Actually anything** under **Stash anything** and enter 值得. Choose **Continue**, leave the optional context blank and choose **Send**. The tutor explains 值得 and mentions practice only if the journal admits it. Try **save 值得** and **save 屠龙之技**. The offline tutor keeps both pieces and admits only 值得 for production practice. Then try asking what 值得 means in a sentence. A standalone web address opens the reading importer with the address filled in. If the Journal needs to know what you want to do with a passage, or which sense of a word you meant, choose **View question**.
6. Open **Practice** for a few cards. On typed recall or choice, **Show me** reveals the expected answer and can be followed by a short memory hook. In the fixture, the queued exercise is followed by a sentence with **分心** highlighted. Tap 演 in 演员 to look up the actors in the sentence. Choose **Let me check** to see what 分心 means, then **I had it right** or **I’d forgotten**. After two other cards, try recalling 分心 in a different situation.

   Open writing is paused in Practice. You can still ask the tutor for focused practice, such as a short recall of a sentence pattern or a choice between two expressions. If you ask for free writing, the tutor suggests a focused alternative. Earlier answers and their feedback stay available.

   Daily mix counts each visit toward the ten-minute daily target. Check your progress in Practice and continue past the target whenever there is useful work. Choose **Wrap up** to finish the current card and any outstanding follow-ups, then see the session summary. **Practice again** takes you back to Daily mix. If you go Home during an active session, choose **Practice** to pick up where you left off.

   When you finish the exercises the tutor had ready, **Good time for a break** shows today’s practice time. Choose **Back home**, **Check again** or **Open Library**. Practice and Home tell you if exercises are waiting for later or if preparation failed. When more practice is ready, choose **Continue practice** or open **Practice** from Home.

   Flag an answered card to discount it as learning evidence and invalidate affected plans. New learning material can take time to reach Practice. The tutor compares it in the background. An empty journal has no starter deck. You can ask the tutor to work a particular point into a later session. [Check daily practice on the fixture](RUNBOOK.md#check-daily-practice)

**Practice keys.** Press **1**, **2**, … for answers in display order.

| Key | Action |
| --- | --- |
| 1 / 2 / 3 on a refresh | **I know it** advances immediately. **Let me check** shows the meaning. **Refresh my memory** adds a note about the original encounter. |
| Space / 2 after **Let me check** | **I had it right** / **I’d forgotten**. Both save your answer and move on. |
| T | Show or hide a cloze translation outside the answer field |
| R / Space | Reveal the answer / continue through a lesson, refresh or feedback |
| A / F | Ask the tutor / flag the exercise |
| S | **Skip exercise** before answering. On feedback, **Skip for today** sets aside a coming retry. |
| K | **I already know this** on a contrast lesson or its quiz |
| N / U | Remove from practice / undo removal |
| P | Start practice or choose **Practice again**, **Check again** or **Try again** |

When feedback offers several retries to skip or a card offers several words to remove, press **S** or **N** to focus each word in turn, then **Enter** to confirm. While typing, **Enter** checks a recall answer and **Ctrl/⌘+Enter** submits a sentence revision. **Tab** leaves the field so you can use the card shortcuts. Shortcuts resume when the card and its feedback are ready.

On a new fill-in-the-blank card, read the English hint first, then fill the gap in the Mandarin sentence. **Show translation** gives you the whole sentence in English and keeps what you’ve typed. You can hide it again. Only **Show me** reveals the answer. Feedback and earlier attempts include the full translation.

A link from Tutor opens the specific answer and its feedback. You can ask about the answer, flag it or attach a [developer note](RUNBOOK.md#collect-developer-notes). Use the return link to go back to your current card or the session summary. Opening an answer records no new attempt or practice time.

In a lesson, look for the bold highlight in the Chinese sentence. You can look up the highlighted words right away. Hover over a word to see its pinyin. If the saved reading couldn’t be matched word by word, hovering shows the whole reading. To see the whole reading on a phone, tap **Pinyin** beside the sentence. With a keyboard, tab to **Pinyin** and press **Space** or **Enter**. Activate it again or press **Escape** to hide the reading.

On a practice card or an earlier answer, tap a Han character to look up a word. You can also select a phrase and choose **Save**, **Save with note** or **Ask** without looking it up first. **Ask** opens Tutor with the selection and its sentence. Your draft stays on the card. Saving keeps the sentence and any note in History, with a link to the answer once there is one. The item stays there even if you skip the card. A save shows interest for future practice without requesting an exercise or changing your score.

On a refresh, you can look up the words around the highlight while deciding. **Ask** leaves a blank for the highlighted expression until you choose a reveal. You can then look up that expression too. On other cards, cues and teaching text are eligible before you answer when they contain none of the expected or accepted answers. On a choice card that asks for the English meaning, the Chinese cue opens for lookup after you answer or reveal. You can then look up the displayed answer and feedback too. A lookup records an encounter and leaves your practice attempt untouched.

## How a word lookup works

The **segmentation lexicon** is the list of spellings the reader uses to find word boundaries around a tap. In the default v1 release, `lex.sqlite` holds spellings drawn from [CC-CEDICT](language-assets/releases/v1/NOTICE.md), an external dictionary.

The **word catalog** supplies the readings and meanings the reader can show for the matched spelling. The reader combines the independently written entries in `catalog.sqlite` with senses learned in this journal.

The older `seed` mode pairs a small word catalog with a [bundled CC-CEDICT excerpt](lookup-experiment/reader-dictionary.sample.u8) that it reads directly by default.

In older documents, “lex set” means segmentation lexicon and “sense catalog” means word catalog. Code names may differ too. You can update them when editing that code for another reason.

Reader decisions use `liquid/d1-ultra` through OpenRouter (`OPENROUTER_API_KEY`). A lookup shows a winning sense at probability ≥ 0.85. The diagnostic lexical-unit question uses the same cutoff. The [reader runbook](RUNBOOK.md#lookup-dogfood-and-decision-ledger) covers model configuration, exporting dogfood decisions, and inspecting the word catalog with `npm run journal:dictionary`. The [lookup comparison](lookup-experiment/README.md) replays 24 taps and selections with a local copy of CC-CEDICT, Gemini Flash Lite and Sol. See [why v1 uses 30,000 spellings](design/segmentation-lexicon.md#the-v1-release-decision).

## Words in conversations

Tap a Chinese word in your own message or a reply in a question or chat. Once the message finishes sending, the popup shows the definition and the same actions as a reading. Select a phrase within one message to use the actions directly or choose **Look up**.

- **Save** keeps the word, sentence and speaker. **Save with note** adds your thought. Reopen the same occurrence to see **Saved** and **Add note**. Follow the link from Home’s History to return to that message.
- **Ask** in Tutor attaches the word and sentence to your next message. In a chat it opens a margin discussion. Reopen the answer from the marker on the message. You can still **Quote message** to discuss the whole turn.

A save tells the tutor what interested you when it picks future practice. It leaves your score and schedule alone.

## Implementation

The TypeScript Agents SDK runs the journal tutor for direct exchanges, word intake, reflection, practice generation, teaching, exercise feedback and reveal hooks. These situations in `src/tutor/situations/` share the tutor's voice and evidence rules and each adds its own instructions, input, output schema and validator. Home routes explicit words to intake and direct questions and guided lines to the tutor. A separate, optional guide suggests two familiar actions and at most one specific question. Keeping a line skips tutor processing. Both photo choices save first, then use a single [photo exploration call](design/architecture/tutor.md#home-capture) per turn. Free input handles standalone links directly and uses the capture decision to choose word preparation, a tutor exchange or a clarification for other submissions. For screenshots in free input, the classifier reads the image alongside the note and returns a short transcription and description. A direct tutor answer also sees the image. Word preparation and background judgments use the stored text as source evidence. The offline fixture uses scripted decisions.

Some [tutor situations](src/tutor/situations/index.ts) work behind the scenes. For example, `admit` decides whether an expression the learner saved, asked about or looked up qualifies for a production lesson ([Intake and admission](#intake-and-admission)).

The journal validates every live or offline result before applying it. The server supplies recent turns and a tool to check practice status when needed. The tutor can retrieve earlier records and link a direct exchange to a reading passage, reflection or particular exercise attempt. The chat partner receives the topic and recent turns of that chat. Margin threads store the selected text and its discussion. History links saves back to their sources. Direct requests can save a word or note or record a practice request for background preparation. The Journal keeps tutor observations and reflection takeaways for background use.

Operators can open **Developer tools** at the bottom of Home and choose **Model activity** to inspect model calls, estimated or reported spend, tools, and the actions and background jobs that caused them. The [operator runbook](RUNBOOK.md#inspect-model-activity) explains how to read the ledger. The live server uses the project associated with its API key. To inspect activity in OpenAI Platform, open that project's Analytics, then Usage for requests and tokens or Spend for costs. Using a separate key for development makes its calls distinguishable from the hosted app. The offline tutor uses scripted comparisons and generated-card examples.

The [hosted service](design/hosted-service.md) stores each learner’s journal and idempotency receipts in PostgreSQL. The local SQLite fixture represents one learner. The [storage design](design/practice-storage.md) shows which tables own practice and how its writes commit. Thread histories, reflections, annotations, queued cards, attempts, tutor observations and action history persist across restarts. Existing prototype journals acquire a first thread and keep their earlier messages and practice records. A request is serialized and its effects commit together. The chat partner streams text updates over the action response, followed by the committed state. Partial replies stay in the browser. A retry uses the original action ID and can recover the completed exchange even if the connection closed before its final update arrived.

The [background tutor](design/practice-curation.md) compares active opportunities for Daily mix when supply runs low or you ask for practice. It can group several expressions from a single question and name the capability worth practising. The [worker](src/practice/curation-worker.ts) fills vacancies and keeps each valid prepared card until use. Owed recalls, follow-ups and retries come first as their gaps allow, followed by ready learner requests. Daily mix then alternates ready scheduled reviews with eligible tutor picks in the tutor’s order. The session never waits for the tutor to choose a card. [Trace a session or a form](RUNBOOK.md#trace-practice-curation)

### The record and priority

Alongside the journal state, both stores keep a learning record (`src/storage/record.ts`): **events** for learner activity and the tutor’s practice callbacks, **judgments** that interpret events, and **targets** for the words, expressions and constructions being trained. Events preserve the learner’s own words in chat lines, questions, notes and exercise answers. Events commit with the action that produced them. The first open with this version converts earlier activity into events without times.

Before grading a typed recall, the journal can pause once for a possible IME slip. It checks local readings for homophones and for one or two extra or missing characters at either end. With a generated language release it also checks whether the text can be split into known words. Edit the answer and press Enter, or choose **Submit anyway**. Only the final submission is graded and recorded.

The journal checks the main answer and listed alternatives by rule, ignoring spacing and punctuation. A nonmatch on either a first attempt or a retry goes to the tutor before the grade is recorded. The tutor receives the cue you saw (including the translation if you opened it), the learner’s submission, the reference and alternatives, and the card’s target and explanation. It credits natural wording that meets the visible cue. A particular word or pattern is required only when the cue asks for it. The result displays the reference and the tutor’s feedback. A small slip outside the target can still earn **Correct** when the meaning is clear. The tutor briefly points out the fix alongside the original answer, both on the card and when you follow a link to the answer. A genuine miss displays the reference and feedback on the difference. When the tutor fails or returns an unusable decision, the journal records the rule miss, shows the card’s prepared explanation and keeps the ordinary retry. [Typed recall and choice](MODEL.md#typed-recall-and-choice)

The answer event keeps the submission in `text`, the main answer in `context.reference` and any listed alternatives in `context.accepted`. Older events may omit the alternatives. The event’s `context.correct` is the grade used by priority and graduation. `context.gradeSource` identifies `rule`, `tutor` or `rule_fallback`. A tutor grade also records `context.tutorVerdict` as `valid_alternative`, `ambiguous_cue` or `miss`. Listed alternatives, tutor interpretations and retry decisions also have judgment rows. The [answer evidence report](RUNBOOK.md#inspect-typed-recall-evidence) reads those records alongside the grade and available shadow decisions.

On a submitted typed recall that misses the rule, the feedback tutor grades the answer. Two background questions independently see the cue, reference forms and submission. The binary fit question uses `gpt-6-luna` on OpenAI Decisions (`OPENAI_API_KEY`). The four-way diagnosis uses `liquid/d1-ultra` on OpenRouter (`OPENROUTER_API_KEY`). Model activity compares binary P(yes) ≥ 0.85 with the tutor’s endorsement and shows every four-way winning label. [Model activity](RUNBOOK.md#inspect-model-activity) · [Typed recall decision experiment](lookup-experiment/typed-recall/README.md)

The private [language notice](src/tutor/situations/notice.ts) reads Tutor questions, margin notes, guided replies, open answers and the unchecked parts of a reflection. It uses the tutor’s response as context. A reflection can supply natural uses and can identify flaws and needs where a takeaway addressed them.

The [chat notice](src/tutor/situations/chat-notice.ts) uses the Tutor model to read a quiet stretch of new messages together. The partner’s preceding replies give context. The check omits images, pasted ranges and explicit quotations and skips a stretch without learner Mandarin. It shares the daily language notice limit. The chat check skips messages already covered by a reflection. The private check on a reflection likewise skips lines the chat check has already read. Old messages have no automatic check. Try the [synthetic chats](docs/evaluation/trials/2026-12-27-chat-notice/run.mjs) offline with Node. Adding `--live` uses `OPENAI_API_KEY` and can make six paid calls. For an exercise, the notice can record whether the learner used or avoided each intended expression.

Choice answers are graded by rule. A reveal records an answer event with an empty learner response and `outcome: "revealed"`. Its rule judgment counts as a miss for priority and graduation. Model activity links the background hook to the reveal action. Judgments name their source and can be rerun. Priority uses the newest completed language notice for each event and the original bounded-exercise grades.

The tutor can keep an additional observation from a learner’s line in reserve. That private possibility creates no learner error or work owed. [Teaching events](src/practice/teaching-events.ts) record a reply’s first confirmed display, a reveal or a completed lesson. The tutor revisits a taught point through an exercise or a lesson with practice when one fits. Observations and selections focus on Mandarin usage, including vocabulary, grammar and register. Comments about the completeness or logic of an answer stay beside that exercise. If the chosen introduction cannot be rendered or graded, the preparation records the reason for deferral. A contrast or refinement never defaults to a vocabulary refresh.

[`src/practice/priority.ts`](src/practice/priority.ts) derives practice eligibility, due state and possible exercises. A clean day needs a correct typed recall or natural use in the learner's own language outside practice. A correct choice records recognition and earns no clean day. A wrong choice counts as a miss. Earlier open-writing answers remain learning evidence. The tutor can draw on a recorded flaw. A natural answer that communicates another way supplies no failure. The journal discounts flagged attempts. Unstudied words from the hosted stash can qualify for a lesson like admitted journal saves. The score order in `npm run journal:priority` is for diagnostics only.

A [new-word lesson](src/tutor/situations/teach.ts) has ordered beats the learner advances with Space or Continue, adapted from the hosted [teaching](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/word-content/prompts/teaching.md) and [bootstrap](https://github.com/swimj/chinese-study-app/blob/hosted-study-final/server/word-content/prompts/bootstrap.md) prompts. The lesson opens with a scene. When a learner’s encounter supplies a situation, the surrounding passage or their own words become that scene. A saved example appears only when it fits. Teaching stays narrow to that use unless the tutor judges a second example, another use or background worth adding. If preparation fails, the word stays new.

Finishing the lesson records a `lesson` event with the sentences taught and a randomly assigned graduation policy and version. Rerunning judgments preserves that assignment. A first typed recall is owed, usually after two other cards. Choosing **Wrap up** during the lesson can bring that recall forward to the very next card. Leaving the app preserves the session and its pending work.

[`src/practice/lifecycle.ts`](src/practice/lifecycle.ts) derives the schedule from the lesson and recorded answers under [policy A, B or C](MODEL.md#recall-and-graduation). A correct typed recall on or after its due day advances the schedule. A miss of any bounded kind resets it. A correct choice records recognition only. The word graduates after the last required clean recall and receives one check-up fourteen days later. A miss reopens it. The journal prepares later recalls and check-ups when due, even with a full supply of tutor picks. Scheduled recalls take at most about half of a session’s cards. A word taught before lesson cards existed settles like a weakness until two clean days.

A target can return in the same session after a lesson, refresh, correction or miss. The purpose of a generated exercise limits its forms (`formsFor` in [src/practice/session.ts](src/practice/session.ts)). Typed recall uses a short English cue or phrase cloze. For independent discretionary practice, a choice needs evidence of confusion such as a repeated miss, or a slip in the learner’s own Chinese followed by a recall. Settling words use typed recall.

A [contrast lesson](design/practice-curation.md#contrast-lessons) can start from a lookup of 只 and another of 只是. The tutor illustrates both and prepares a two-way choice for a few cards later. **I already know this** closes that comparison on either card before answering. An explicit request for the pair still goes straight to practice.

Open writing in Practice is off by default. To enable future open cards, set `JOURNAL_OPEN_WRITING=1` in the journal directory’s `.env` and restart the journal. See the [learning model](MODEL.md#recognition-and-open-writing) for how saved cards and answers are handled.

Run `npm run journal:priority` here to see each identified contrast, its open or retired state, and its correct choice days. The journal replays the options on answer events or, for older events, the card kept with the original attempt. History without a recoverable comparison keeps the existing choice eligibility rule. Two correct days retire a comparison. A later substitution of that form reopens it. [Learning model](MODEL.md)

When **Language notice** creates a practice target from a specific flawed use, Daily mix first brings back the learner’s line. Continue reveals a natural way to say what they meant and a contrasting example when the original wording serves another purpose. Targets attributed to the same slip share one lesson. The tutor prepares the lesson and a fresh typed cloze together. The cloze asks for the expression as it would be said in the new situation. It follows the same two-card gap and can come immediately when the learner wraps up or runs out of material. Both the `lesson` and `answer` records carry the source event, line and wording. A chat notice also teaches expressions already in the Journal and gaps such as 我在图书馆老是 get distracted。 The lesson can introduce 分心 without calling the English a mistake. The answer counts toward the original target’s weakness history. An unfinished recall carries over to the next Daily mix. Older noticed targets with no source line and ordinary vocabulary needs keep their existing practice paths. [Try the scripted example](RUNBOOK.md#try-a-noticed-correction-in-practice)

The tutor reserves sentence-first refreshes for genuine unfamiliarity with an expression. A word or expression can qualify with a need, flaw or miss in the last fourteen days and no subsequent clean recall or independent use. A taught word also qualifies when a scheduled strengthening recall is due and it has zero clean recalls toward graduation. The callback draws on the recorded encounter and its sense. When the only source is an earlier lesson or exercise, it quotes that card. First recalls after lessons, graduated words’ check-ups and exercises for a demonstrated contrast keep their existing forms.

The tutor prepares the refresh sentence, a brief Chinese-first note and a typed recall in a different situation together. The opening card highlights the expression. **Let me check** shows its meaning. Choose **I had it right** or **I’d forgotten** to record how the check went and continue. **Refresh my memory** shows the prepared note and its source callback.

The ungraded attempt stores `remembered`, `checked` or `refreshed` as its answer. The corresponding `refresh` event records that choice and the sentence. Continuing after a check adds `checkOutcome` (`confirmed` or `forgotten`) to the same attempt. Older checks and checks awaiting a response show **Let me check** without an outcome.

Either outcome leaves priority and the reserved recall unchanged. The recall opens after two intervening cards, or sooner when the learner wraps up or other material runs out. It records an ordinary graded `answer` with the same target and a `followUpTo` link to the opening card. The journal keeps the reservation with the session across reloads. The offline tutor uses authored pairs for the senses it supports.

After a miss or reveal on a typed recall or choice, Daily mix brings the target back after two intervening cards, or sooner when the learner wraps up or other material runs out. A single word needs two correct answers after its latest lapse. After the first, one filled pip and one empty pip beside **Correct** show that one more correct answer will finish the word for this session. This follows the [interface principle for repeated actions](DESIGN.md#principles). A retry of the original choice counts toward those two and keeps its recognition grade. Expressions and constructions keep their original exercise and close after one correct answer. Practice uses the recorded target kind. For an unclassified form, it treats one or two Han characters with no spaces or slots as a word.

On a missed typed recall, the feedback tutor can keep the retry, release the work opened or joined by that miss, or replace the retry with a contrast. The contrast asks for the same target in a fresh situation where the learner’s wording would say something different. A single-word contrast counts as a variant. A missing decision or unusable contrast keeps the usual retry. The recorded miss counts toward priority and graduation.

To try the offline pairs in Daily mix, ask the tutor for practice on **毫无关系** or **让人觉得**. Wait for [background curation](RUNBOOK.md#trace-practice-curation) or restart the fixture server. Answer **毫不相关** on the power-cut cue to see the tutor credit a valid alternative. Answer **让我感觉** on the empty-station cue to get a later recall about a courtyard you have never visited. Answer **让人觉得** there to finish the contrast.

For a word, each miss can prepare one typed cloze in a new situation for the same sense, up to two per word in the session. The first retry takes a prepared cloze if one is ready. Otherwise the original is immediately available, and a late cloze can appear on the next retry. Prepared clozes survive reload. With two alternatives available, a random assignment determines whether the original separates them or the least recently seen cue comes next. The opening answer event records that assignment in `wordRetryPolicy`.

To try it offline, reveal the fixture’s **分心** driving cloze. Its next recall asks about distraction during a match.

When feedback supplies an expression worth reinforcing, the tutor can prepare a typed recall in a new situation. A correction on the missed expression serves as its retry. Other corrections, retries and refresh follow-ups can stay open alongside it.

Feedback on an answered open card can still reserve a revision card. After two intervening cards, or sooner when the learner wraps up or other material runs out, the learner sees a short Chinese sentence with the same flaw in a new situation. Listed fixes earn rule credit. For any other answer, the tutor checks whether the revision sounds natural, preserves the meaning and resolves the point. A miss gets feedback on that point. The revision answer links to the original attempt through `sourceAnswerId`. The session closes this work after one answer, and the original writing keeps its `landed` judgment. [Try a revision on the offline fixture with open writing enabled](RUNBOOK.md#try-a-revision-card)

For an expression recall, a `callback` event links to the original answer by `ref` and records the expression, the tutor’s reason, the session and the reserved card. The original exercise keeps its intended targets. Each retry or callback attempt records an ordinary graded `answer` with `sourceAnswerId` linking to the original attempt. **Skip for today** records a separate `skip` linked to that attempt and keeps the expression out of practice until the next learner day. The original grade stays in the record.

Use **Skip exercise** to move on without answering. The journal retains the skip, any earlier miss and the time spent on the card. Skipping adds no attempt or schedule credit. The expressions rest until 4 a.m. local time. After that, Daily mix can bring back owed work in a fresh exercise.

Use **Not worth studying** on a practice card to remove its word or expression from all future practice. On a card with several forms, choose the one to remove. Practice advances immediately and records no new answer or miss. **Undo** is available through the next card, including while its feedback is showing. Moving past that card closes the Undo window.

Daily mix counts active time toward the daily target. Time counts while Practice is visible and focused on a card, its feedback or the wait for another exercise. You can ask the Tutor there or leave a card unfinished and keep your time. Switching away pauses the clock. So do two minutes without typing, clicking, tapping, scrolling or moving the mouse. Return or interact again to resume. If you practise across 4 a.m., each waking day gets its share.

The tutor aims to keep two days of practice ready. A day’s worth averages the last five 4 a.m. practice days with tutor-picked openings. Each missing day contributes ten openings. Scheduled reviews, requests, retries and follow-ups don’t count. After you stop, the worker refills only below one day’s worth. A lesson waiting for another quiz to finish still counts, as does a card set aside for today. Requests get their own preparation even with a full supply.

**Wrap up** keeps an unanswered card in place, including your draft and any translation you opened. Finish or skip it, and Daily mix serves only outstanding follow-ups before ending. On a feedback screen, **Wrap up** advances straight to those follow-ups or ends the session. A new lesson or refresh already has its recall reserved. A lesson from older history can require background generation for an owed first recall.

The tutor weighs new words alongside other opportunities. Neither the number of weak or settling words nor a fixed pace per day or per card blocks a lesson. Practice finishes the first recall before offering another lesson. See the [recall and graduation rules](MODEL.md#recall-and-graduation).

### Intake and admission

A word brought in from Home is first explained, then judged for [admission](MODEL.md#intake-and-admission). **Save word** requests a save explicitly. In free input the capture decision marks a word as a **save** when the learner's own words explicitly ask to keep, learn or practice it (save 值得), and as an **ask** otherwise: a bare word, or a word with where they met it. Word intake (`src/tutor/situations/word-intake.ts`) returns, beside the word's gloss and example, an `explanation` of what it means where the learner met it and its register; the reply leads with it and adds one line on practice only if the word is admitted. The word stays in History either way.

[Word intake](src/tutor/situations/word-intake.ts) sees the same dictionary as the popup, including this learner’s learned senses. The existing tutor call can choose a sense directly. The Journal checks that the ID was offered for that spelling. Only a proposed new meaning goes through [background dictionary growth](design/architecture/reader.md#catalog-growth-and-learner-evidence). The reply and save are already available while that check runs. A local use stays with the save. A reusable addition becomes available in other passages. Words from ChatGPT notes follow the same path.

Home saves, saves requested during clarification, tutor stashes, and the `addWord` action all go through the same back-office judgment as a bare ask. Each judgment records its source (for example, `model:gpt-6.2-sol/admit-v3`), the request it read, the deliberate-save flag and a decision with a reason for each form. A reusable expression can earn practice on its first encounter. Other intakes, selections saved from readings or practice, and the learner’s own language can strengthen the case. The explanation and the word saved in History belong to the original encounter.

One lookup in Read or on a practice card can supply evidence when judging a save or ask. Two independent lookups of the same form make it a candidate in its own right. The threshold applies separately to each accepted sense ID, with unidentified answers in their own group. A tap or deliberate selection and its **Check in context** rechecks count once, using the latest answered, unflagged result for that gesture. The evidence includes the number of gestures, distinct readings and distinct cards, the first and last encounter times, and the most recent sentence, gloss and pronunciation. Lookups in different parts of the same card share a source.

Before a background comparison, the worker reviews up to **three** eligible lookup candidates for admission. Further admission judgments wait for a later pass. The journal derives candidates from the reader ledger for each pass and appends the judge’s request, decision and reason to `lookup_admissions`. An admission on current evidence can qualify a form for a lesson. Recognition work has its own eligibility rules. More taps on the same sense can leave an existing grant in place while its source remains valid. Practice schedules one target per spelling and keeps the sense taught in a lesson based on lookups for its recalls. The original lookups stay in the ledger. [Candidate threshold and pass cap](src/intake/lookup-admission.ts)

In the offline fixture, 散场 appears in two readings and qualifies for a lesson. 一群 appears in two readings and can get a read check in its concert-essay sentence. 氍毹 comes up twice in one reading, which counts as one source. 樟木箱 has one lookup. Run `npm run journal:rejudge -- --demo` to see the admission decisions and counts.

Practice keeps one target per spelling. For linked saves, the latest admitted intake points to the save whose dictionary sense supplies the reading and meaning. A switch replaces unattempted work for the old meaning and keeps the schedule. The newest completed admission per event counts, and any admitting encounter can qualify a form for teaching unless the learner removed it in practice. A failed first judgment leaves the word in History. A failed rerun leaves the previous decision in force. If a rejudge removes the last admission for an exact form, the journal retires it from all practice, including read checks and queued or owed cards. A later admission can reverse a rejudge retirement. A learner removal takes precedence over automatic admissions until the learner undoes it or explicitly saves the form again. `npm run journal:priority` shows the reason for retirement alongside the recorded practice history.

Old unconditional saves (`rule:admit-v1`) and words saved before admission existed keep their admission until reviewed. For a legacy piece with no record of intent, the judge receives the original wording when available and an unknown save flag. The [rerun command](RUNBOOK.md#rejudge-saved-words) previews changes and their reasons. A reader **Save** still keeps a selected passage. An ordinary tutor question can be answered without creating a word piece.

Read checks compete in the same comparison as other work. Daily mix can serve up to **three read checks** in the current waking-day portion of its deck. A lookup sense qualifies after lookups in two distinct sources, in any combination of readings, practice cards, and Tutor or chat messages. Looking up the same sense in two messages in one conversation qualifies. Re-tapping it in the same message counts once. Lookups without a sense ID from the word catalog must agree on the gloss and pronunciation. A lesson completed in the last 14 learner-local days also qualifies its word. The journal chooses the most recent eligible encounter with a recorded meaning and sets aside words already in play. The card uses the recorded sentence or the word alone and works offline.

Revealing a read check shows its meaning and pinyin when available. If the encounter lacks a reading, the local catalog can supply an unambiguous one. **Knew it** sets the word aside from read checks for seven learner-local days. **Didn't know** allows it to return in a later session. A flag discounts the response. Each judgment records recognition only, and a word gets at most one read check in a session. [Read-check selection and intervals](src/practice/read-checks.ts)

Older journals keep [past reminder responses](design/architecture/practice.md#read-checks-and-open-work) and their answer links. They count as exposure without recall credit. Opening the journal retires unanswered reminders without recording a response.

### Learning days

The ten-minute practice target and curation rollover use a waking day beginning at 4 a.m. local time. The recall schedules and check-up (`src/practice/lifecycle.ts`), clean days and practiced today (`src/practice/priority.ts`), and the separate limit on language notices (`judgedToday` in `src/storage/record.ts`) use the local calendar day.

The journal stores UTC ISO timestamps. `src/practice/day.ts` derives the day keys using the learner’s IANA time zone. The browser reports its zone on each visit and updates `settings.timeZone` if it changed. Until that first report, the journal uses the server machine’s zone. `npm run journal:priority` prints the zone in use. Operational dates use UTC for backups, log names and times shown in command-line reports. [Model activity](RUNBOOK.md#inspect-model-activity) has its own display time zone, saved in the browser. It defaults to UTC.

### Reading the graduation experiment

`npm run journal:priority` on the fixture ends with the experiment. Each word taught on a lesson card has one line with its taught day (the learner's) and assigned policy, then where every policy would place it on the same evidence: `first recall`, `1/2 clean, due 2026-11-26`, `graduated, check-up 2026-12-10`, or `checked pass` / `checked miss`. The assigned policy carries a `*`. Two summaries follow. **Assigned** scores each policy over its own words; this is the experiment's result. **Shadow** replays every word under each policy; it is counterfactual, because the recalls actually asked for followed the assigned schedule, so a shorter policy in shadow sees only the recalls a longer one happened to ask for. Each summary gives words, how many graduated, check-ups passed of those taken, and the mean typed recalls from teaching to the first graduation, including the recall in the lesson's session. Compare policies by check-up pass rate against recalls spent; with a handful of words, read the rows rather than the rates. `--json` prints the same data.

## Where Journal tests belong

**Choose the cheapest test that catches the bug on the app's actual path.**

1. **Node unit test** first. [src/intake/capture-ui.test.mjs](src/intake/capture-ui.test.mjs) runs
   the composer with a simulated DOM (`happy-dom`).
2. **API or storage boundary** if the bug depends on it. Check existing
   [learner scenarios](scenarios/README.md).
3. **Browser** only for layout, focus, keyboard or IME behavior, page lifecycle,
   browser storage, or wiring you can't verify another way. Use a second
   engine only when engines differ on that behavior.

Inspect visual changes in a real browser. A one-time check can suffice.

**Expect unrelated changes to merge.** Give tests their own inputs. Tie
fixtures and assertions to details of the checkout only when the behavior
requires them. For example, the [updater decision tests](hosted/test/update.test.ts)
use a [small target version](hosted/test/update-target/) with its own migrations
and dictionary. One [integration test](hosted/test/update-release.test.ts)
prepares the tracked Journal directory and runs its operator on PostgreSQL 17.
A new operator import needs no change to the fixture.

Practice illustrates how to split the checks across those levels.

- [Practice controls in Node](src/practice/practice-ui.test.mjs) load the real page code
  and check the label and request for each P button. Only **Try again**
  should send `continue: true`.
- [Practice by keyboard](browser-tests/practice-keyboard.spec.mjs) presses P
  once to check that focus reaches the answer field. It also checks that
  choice labels and keycaps fit with enlarged text.
- [Session tests](src/practice/session.test.ts) reopen the journal for every refresh
  outcome and check how the later recall is graded. The
  [browser journey](browser-tests/practice-refresh.spec.mjs) checks focus,
  touch and returning from a saved answer after reload.

**Each test must earn its place.** Keep unstable or high-value behavior
covered. Drop redundant checks of stable behavior. Nearby tests don't dictate
the level. Extend or replace one before adding a near-duplicate. Avoid a
browser case per option.

Deleting tests is normal upkeep. When adding a browser test, look for older
ones nearby to merge or delete. Say what went and why in the PR.

**Aim for five minutes for the whole browser CI job.** The run summary
shows elapsed time and test count. The **Report browser budget** step lists
individual tests from slowest to fastest. Going over triggers a warning and leaves
the PR unblocked. First merge, move or delete redundant checks. If the
remaining coverage is essential, explain why in the PR and take the extra
time. Consider splitting into parallel suites only after that review.

## Checks

From the repository root, run `npm ci`, then the type check and Node
tests. Install zsh for the tunnel cases and fetch the dictionary once for
the v1 integration cases. CI runs `npm test` on Journal PRs, including
hosted script changes, and requires it before publishing the hosted image.

```sh
python3 language-assets/tools/fetch_release.py v1
npm run check
npm test
```

The [learner scenarios](scenarios/README.md) use Firefox, temporary journals,
the seed dictionary and offline model replies.

```sh
npx playwright install --with-deps firefox
npm run test:scenarios
```

For the [browser suite](playwright.config.mjs), install Google Chrome and run

```sh
npx playwright install --with-deps webkit
npm run test:browser
```

New tests run in desktop Chrome. Mark individual tests with
`{ tag: '@chrome-phone' }` to also check a touch layout at 390 × 844, or
`{ tag: '@webkit-phone' }` for engine-sensitive behavior such as touch
selection and focus. Pair a phone tag with `@phone-only` for a journey
that has no desktop version. Each worker has a temporary offline journal.
Use [fixtureTest](browser-tests/isolated-fixture.mjs) for a fresh journal
per test when changing history.

Run `npm run benchmark:browser` separately in Chrome to measure practice
redraws and developer note screenshots. These timings stay out of CI.
