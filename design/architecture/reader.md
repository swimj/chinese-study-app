<a id="from-a-lookup-gesture-to-a-catalog-sense"></a>

# From a lookup gesture to a sense in the word catalog

A learner can tap one character or select an exact expression in a reading, a practice card, a chat message or a Tutor reply. One request answers “what does this mean here?” A separate job decides whether that answer belongs in the word catalog for future lookups. [Architecture overview](../../ARCHITECTURE.md)

## Match the span and decide whether a card fits

`POST /api/reader-lookup` accepts a location and UTF-16 offsets. For Read, `src/reading/reader-workflow.ts` resolves document and block IDs against the journal. For Practice, chats and Tutor, it takes the displayed text with a card-part or message reference. That preserves the occurrence even if the learner moves on. [Request shapes and range resolution](../../src/reading/reader-lookup-input.ts) · [Lookup workflow](../../src/reading/reader-workflow.ts)

```mermaid
flowchart TD
    H["POST /api/reader-lookup<br/>src/reading/reader-workflow.ts"] --> L["src/reading/reader-dictionary.ts · lookupLocal<br/>lex.sqlite + learned forms"]
    L --> M["src/reading/reader-lookup-service.ts<br/>catalog.sqlite + journal senses"]
    M -->|candidate cards| D["src/reading/reader-decision.ts · decideReaderCard<br/>liquid/d1-ultra"]
    D -->|"positive winner ≥ 0.85"| Q["Return selected card<br/>catalog route or seed mode’s dictionary route"]
    D -->|negative, low confidence or error| S["src/reading/reader-model.ts · context<br/>gpt-6.1-terra by default"]
    M -->|no candidate or decision offline| S
    M -->|Check in context| S
    S -->|usable response| X["Contextual gloss for this occurrence"]
```

Locally, the default v1 language release supplies two read-only databases. The [hosted worker](../hosted-service.md#what-travels-with-a-learner) builds the same lookup indexes from PostgreSQL. The segmentation lexicon identifies spellings. The word catalog supplies ordered senses, each with a reading and learner-facing label. A tap gets a proposed span when forward and backward maximum matching agree. A selection can match the exact selected spelling. The service augments the release with the journal's active learned entries. In seed mode, a clear CC-CEDICT gloss can supply a candidate when the catalog has none. [Release loader](../../src/reading/reader-language-release.ts) · [Local matcher](../../src/reading/reader-dictionary.ts) · [Lookup service](../../src/reading/reader-lookup-service.ts)

The decision model sees the marked occurrence in its sentence, or the full input if the span crosses a sentence boundary. For one candidate it answers Yes/No. For several it chooses a sense or **None fits**. A positive winner with probability **at least 0.85** returns the stored card. A negative winner, lower probability, timeout (1.2 seconds), missing candidate or unavailable decision service sends the original gesture and full lookup text to the context model. It can choose a span containing a tap and must honor an exact selection. **Check in context** takes that path directly using the previous decision ID. If the context model is offline or returns a provider error, the service can answer an initial reading gesture with an authored example in demo mode or when there were no candidate cards. The offline practice fixture has its own examples. Otherwise the lookup is unavailable. [Decision and cutoff](../../src/reading/reader-decision.ts) · [Policy](../../src/reading/decision-policy.ts) · [Context model](../../src/reading/reader-model.ts) · [Contextual prompt](../../lookup-experiment/models.ts)

## Catalog growth and learner evidence

Before replying, the workflow writes an immutable decision with the input, source, release identity, candidates, route and returned answer. A recheck has its own ID and records its parent decision in `previousDecisionId`. The learner can mark a contextual answer wrong. The local ledger stores flags in separate files. The [hosted store](../../hosted/storage/journal.ts) keeps feedback beside the original decision in PostgreSQL. [Lookup ledger](../../src/reading/reader-ledger.ts) · [HTTP routes](../../src/server/application.ts)

```mermaid
flowchart TD
    R["src/reading/reader-workflow.ts<br/>lookup or recheck"] --> E["src/reading/reader-ledger.ts · *.lookups/<br/>decision JSON and separate flags"]
    F["POST /api/reader-lookup/feedback"] --> E
    E --> W["src/reading/reader-growth-queue.ts<br/>replay unprocessed decisions"]
    S["Stash save · pending new meaning"] --> W
    W --> J["src/reading/reader-growth.ts · processReaderDecision<br/>link, add or keep occurrence only"]
    J --> C["src/reading/reader-catalog.ts · *.catalog.json<br/>entries and receipts by decision ID"]
    E --> P["src/reading/lookup-encounters.ts<br/>evidence for admission and read checks"]
```

The diagram shows local storage. The ledger doubles as the worker's to-do list, and a catalog receipt records its progress. The worker uses the lookup route to decide whether to call the growth judge. An accepted catalog card can link directly to the chosen sense. For other eligible answers the judge sees the passage with its focus, gesture, displayed answer and candidates. It can link an existing sense, add a reusable sense attested by this occurrence, or keep the explanation local to the passage. The worker checks for concurrent catalog changes before publishing and scans the ledger again at startup. An answered, unflagged contextual recheck supersedes the original decision’s support. A wrong-answer flag withdraws the flagged decision’s support, which can hide a learned sense or restore the original decision as evidence. The release databases stay read-only throughout. [Growth queue](../../src/reading/reader-growth-queue.ts) · [Growth judge](../../src/reading/reader-growth.ts) · [Catalog publication and visibility](../../src/reading/reader-catalog.ts)

[Word intake](../../src/intake/word-intake.ts) can link a supplied sense immediately or keep an explanation with one save. Only a proposed new meaning sets a pending flag on the saved word. The same queue checks it against the current dictionary using the submitted form, context and clarification replies. The worker records a receipt keyed by `stash:<save ID>` and applies it to the pending save. Startup resumes pending saves, including a receipt published just before a crash. No popup gesture is created. Practice can join a contextual popup to the same saved sense by its receipt while keeping the original gesture for admission.

Rewording a sense keeps its ID. A split, merge or replacement gets fresh IDs. Receipts stay with the original sense so successors do not inherit its evidence. [Release transitions](../../src/reading/reader-language.ts)

Practice reads its own projection of the lookup ledger. A gesture and its rechecks count once, using the latest usable, unflagged answer. Its form and sense ID come from the served answer. A later growth receipt can record a link to a sense in the word catalog without changing what the learner originally saw. This is why one occurrence can improve the catalog while supplying only one encounter toward practice. [Encounter aggregation](../../src/reading/lookup-encounters.ts) · [Admission and read checks](practice.md)
