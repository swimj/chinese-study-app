# Working on the Mandarin Journal

Learners save things they read, hear or want to say in Mandarin. An AI tutor answers
questions and picks what to practise later.

**Hosted is the product.** Justin and invited learners use the hosted Journal.
Design, prioritize and describe work for it. The local SQLite version is for
development and tests with made-up data. Keep it working for that, but don't
add features, polish or migration steps for using it as a personal journal.
Leave it out of briefs and PRs unless the change affects it. It will probably
be removed later.

## Run and test

**Use this checkout's fixture. Never open Justin's old local journal or
his hosted Journal from an agent worktree.**
Run from the repository root with Node 24.13 or newer and Python 3.

```sh
npm ci
python3 language-assets/tools/fetch_release.py v1
JOURNAL_PROFILE=fixture JOURNAL_DB= JOURNAL_DEMO=1 npm start
```

Open the printed address to try the offline tutor. In another terminal, run
`npm run check` for TypeScript and `npm test` for Node tests (tunnel tests need zsh).
See the [README](README.md#checks) for other suites.

Choose the [cheapest test](README.md#where-journal-tests-belong) that catches the bug.
Use browser tests only for browser behavior or wiring you can't verify another way.

## Where to work

- [src/reading/](src/reading/) holds readings, imports, lookups, the dictionary and their tests.
- [src/intake/](src/intake/) holds capture, word intake, admission and their tests.
- [src/activity/](src/activity/) holds the model call list, costs, model activity and their tests.
- [src/practice/](src/practice/) holds sessions, scheduling, exercises, curation and their tests.
- [src/tutor/](src/tutor/) holds Tutor, chats, prompts, notes from ChatGPT and their tests.
  [src/tutor/situations/](src/tutor/situations/) defines tutor tasks.
- [src/storage/](src/storage/) holds the learning record, SQLite, backups, attachments and their tests.
- [src/server/](src/server/) holds the local server, startup, access checks, shared HTTP code and their tests.
- [src/tools/](src/tools/) holds commands, reports, demo data and their tests.
- [src/journal.ts](src/journal.ts) holds the journal. The root holds configuration and guides.
  [ARCHITECTURE.md](ARCHITECTURE.md) traces lookups, tutor turns and practice.
- [public/](public/) holds the browser UI. [extension/](extension/) imports readings from Chrome.
- [language-assets/](language-assets/) supplies the lexicon and word catalog.
- [hosted/](hosted/) handles sign-in, PostgreSQL and background work.
- [scenarios/](scenarios/) tests learner journeys. [browser-tests/](browser-tests/) covers browser interactions.

See the [learning model](MODEL.md) for practice and grading and [design notes](DESIGN.md)
for the interface. For Home, read the [arrival study](design/home.md) alongside
[Stash anything](design/stash-anything.md) for capture and Tutor previews.

<a id="11-project-context-and-task-scope"></a>

## Project context

If `git config sm.context` names a directory, always read its `DIGEST.md` and
consult relevant documents in its `INDEX.md`. Treat these as background only.
Justin's request and clarifications define the work. Flag material overlap.

Justin gives agents standing authorization to send relevant follow-ups, observations
and ideas to the Chief inbox with `sm -i csa handoff`. Prefer this path for ideas
that arise during work. Hand-ins wait for review with Justin. Get approval before
accepting or dismissing hand-ins, creating portfolio tasks or changing other
external planning records.

Decide routine details independently. Preserve unrelated work. Discuss scope changes
first. If interpretations differ materially, state your assumption early with an
example and continue reversible work. For unresolved questions about product promises,
data meaning or architecture, show Justin a case and recommendation before implementing
that part. Ask before hard-to-reverse steps with unclear outcomes.

## Protect data

- This repository is public. Keep learner data private and secrets out of commits, logs and artifacts.
- Use production data read-only for analysis. Get specific authorization for each production change.
- Leave databases, backups and sources in ignored `data/` alone unless instructed otherwise.
  They may contain private data from the [retired study app](https://github.com/swimj/chinese-study-app/tree/hosted-study-final).
  Preserve useful exports and scratch files unless disposal is authorized.
- Identify the target before writing. Explain changes or resets to development data.
  Ask before irreversible changes unless their scope is already authorized.
  Follow the [local](RUNBOOK.md) or [hosted runbook](hosted/RUNBOOK.md) and retain required evidence.
- Change persistence in its owning module with tests. Store backend timestamps as
  UTC instants and derive learning days in the learner's time zone.

## Making changes

- **[Code](docs/development-principles.md).** Preserve shared behavior and regression
  coverage. Avoid single-machine assumptions in hosted code. Keep TypeScript strict.
  Justify `any`. Fail loudly on broken programmer invariants. Keep HTTP handlers thin,
  preserve validation and status codes, and update client contracts with endpoint changes.
- **[Prompts](docs/prompt-development.md).** Read the closest working prompt in full,
  even for original work. Identify principles and examples to reuse. Before a substantive
  draft or revision, outline the goal, what the model sees and how it should use that evidence.
  Draft from your outline. Bring Justin a case and recommendation if plausible
  interpretations would yield materially different results and intent is unclear.
- **UI.** Show the next action and its consequences through controls, labels and
  layout first. Omit redundant instructions. Keep words that teach, explain
  consequential choices or help someone recover from errors.
- **Developer tools and guides.** Walk through the developer's steps. Keep routine
  tasks short. Explain failures and fixes. Guard against unintended spending and
  data exposure. Keep safeguards only for risks likely or serious enough to justify them.
- **Design for agents.** Agents do most of the engineering on this project. When
  building tools and workflows for them, give them room to accomplish their goals.
  Justify restrictions by the consequences of particular actions.
- **[Docs](docs/documentation-authoring.md).** [Flag conflicts](docs/documentation-principles.md#intent-evidence-and-disagreement)
  between promises and behavior. Keep guides current. When a promise changes,
  update its contract and tests alongside the code.
  Use the [living-doc skill](.agents/skills/living-doc/SKILL.md) for evolving discussions.
  Keep shared guidance here. [CLAUDE.md](CLAUDE.md) imports it.
- **Delegation.** Use subagents when independent work or review helps. Keep coupled
  work together. For simple tasks, give a self-contained brief and select a cheaper
  model and reasoning effort when quality holds. Use separate worktrees for independent
  implementations. The coordinator integrates and verifies.

## Verification and delivery

Define success before substantial user-facing changes and exercise those flows
in the UI. Use [independent evaluation](docs/evaluation/coordinator.md) when useful.
**Check visual changes in a real browser** in their actual container. Check wrapping
and readability in narrow desktop panels and with enlarged text. Try relevant long
labels, large values, empty states, expanded disclosures and keyboard access.
A one-time check can suffice. Report any missing browser checks.

For model judgments or generated content, inspect representative outputs, name
the model path and flag quality questions left open by fixtures or test doubles.
Compile and build substantial code changes. Run broader tests as risk warrants.
Check documentation for accuracy and broken links. Review the final diff.

Implementation normally ends in a verified [review PR](docs/stacked-feature-development-and-review.md).
Use GitHub for one PR and the installed `gt` CLI with one writer for stacks.
Justin authorizes pushing task branches and opening or updating review PRs only
after verifying `origin` is `https://github.com/swimj/chinese-study-app.git`.
This excludes merging, deploying and publishing elsewhere. Force-push only with
`--force-with-lease` on an existing task branch to update a PR you created or are responsible for.
Never rewrite someone else's branch or one outside the task.
Check the execution context for sandbox failures. Report and respect explicit access denials.

After the same `origin` check, agents may also push PR screenshots to the public
`pr-screenshots` branch. Use fixture data only. Never merge this disposable branch.
Only images needed by a current guide belong in `main`. Use a unique folder per
PR and a fresh filename per upload. Retry on HTTP 409.

```sh
file=/tmp/home.png; shot=pr-123/home.png
base64 < "$file" | gh api -X PUT "repos/swimj/chinese-study-app/contents/$shot" \
  -f branch=pr-screenshots -f message="Add $shot" -F content=@- --silent
```

In the PR description, use `![Home](https://raw.githubusercontent.com/swimj/chinese-study-app/pr-screenshots/pr-123/home.png)`.

Report results, verification limits, open choices, documentation gaps and remote
changes. Include the PR link and review state when published.
