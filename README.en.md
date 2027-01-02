<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio icon" width="88" height="88" />
</p>

<h1 align="center">AI Novel Writing Studio</h1>
<p align="center"><strong>Biz Novel Studio · From the first idea to the final chapter</strong></p>
<p align="center">AI Director V2 plans the book, drafts chapters and tracks loose ends. You choose where to stop and which edits to keep.</p>
<p align="center"><sub>Open-source AI novel writing assistant · Windows · macOS · Linux · Self-hosted Web · API or local Ollama</sub></p>

<p align="center"><a href="README.md">简体中文</a> | English</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><strong>⬇ Download the desktop app</strong></a> ·
  <a href="https://demo.biznovelstudio.com"><strong>▶ Try without a key</strong></a> ·
  <a href="https://biznovelstudio.com"><strong>🌐 Website &amp; docs</strong></a> ·
  <a href="#quick-start"><strong>🚀 Quick start</strong></a> ·
  <a href="#run-from-source">Run from source</a> ·
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues">Report an issue</a>
</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/github/v/release/ExplosiveCoderflome/AI-Novel-Writing-Assistant?style=flat-square&amp;label=Windows%20Desktop&amp;color=17556b" alt="Latest desktop release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-17556b?style=flat-square" alt="AGPL-3.0 license" /></a>
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX%20DO-Community-FDD835?style=flat-square&amp;labelColor=222" alt="LINUX DO community" /></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>

---

[![Biz Novel Studio — plan the book, draft chapters and track plot threads](./images/readme/studio-cover-en.webp)](#from-outline-to-manuscript)

**Biz Novel Studio** is an open-source AI novel writing assistant for long-form fiction, serialized web novels and short stories in English and Chinese. Start with a sentence, a conversation or an outline. AI Director V2 plans the book in volumes and chapters, then drafts, reviews and saves the chapters you select.

**[Explore the demo without an API key](https://demo.biznovelstudio.com)** to read and edit a sample. Copies reset daily. AI generation and export are disabled. **[Download the desktop app](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)** or [self-host the web app](#run-from-source) to write with your own model API or local Ollama.

[Quick start](#quick-start) · [Features](#what-it-can-do-today) · [Manuscript protection](#the-author-stays-in-control) · [Director V2](#how-director-v2-works) · [Screenshots](#feature-preview) · [Agent workflow](#the-creation-chain-from-idea-to-chapter) · [Docs](#documentation) · [Releases](#whats-new) · [Contribute](#contributing)

## From outline to manuscript

**AI Director V2** · This book has a target of four volumes and 200 chapters. The author has selected chapters 1–3 on the right. Review the opening before you ask Director to continue, or write chapter four yourself.

[![AI Director V2 shows a four-volume outline, all seven planning stages complete and chapters 1–3 ready to draft](./images/readme/studio-director-en.webp)](./images/readme/creation-flow.webp)

**Chapter drafts** · With stage approvals on, Director waits for your go-ahead. The first three chapters are drafted. The right panel flags two issues in chapter two. Review them, make any changes in the [chapter editor](#chapter-editor) and decide when to continue.

[![The writing workflow shows drafting, review and saving. The right pane awaits approval for chapters 1–3 and flags two items in chapter two.](./images/readme/studio-writing-en.webp)](./images/readme/writing-review.png)

<sub>These screenshots show two different projects in the Chinese interface. Click either image to see the original.</sub>

### When does the reader need an answer?

Look up where you planted a clue, which hints the reader has seen and when the payoff is due. Then check the character graph to see who is on whose side. The first entry below is due in chapters 1–3 and still awaits a payoff.

| [Check the payoff window](./images/readme/foreshadowing.webp) | [Trace a relationship](./images/readme/character-graph.webp) |
| --- | --- |
| ![The payoff ledger tracks setup, hints, pending payoffs and resolutions by chapter](./images/readme/foreshadowing.webp) | ![The character graph shows allies, rivals and changing relationships](./images/readme/character-graph.webp) |

### What if you change your mind halfway through?

Suppose a supporting character should enter five chapters later. Ask the **AI book editor** to show which profiles and outlines would change. Select the edits to accept, or leave a direction for future chapters. If you're rewriting an existing chapter, compare both drafts before replacing the original.

[See the book editor](./images/readme/character-ai-editor.webp) · [Follow the writing process](https://biznovelstudio.com/en/creation-flow) · [Review a finished manuscript](https://biznovelstudio.com/en/features/auto-director)

## Quick start

### Choose a creation entry point

| Goal | Start here | What you need |
| --- | --- | --- |
| Explore a sample book | [Online demo](https://demo.biznovelstudio.com) | A browser. Copies reset daily, so keep original manuscripts elsewhere. |
| Write on your computer | [Windows, macOS or Linux desktop app](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest) | One working text model. No development tools required. |
| Run your own web app | [Run from source](#run-from-source) | Node.js 24 and pnpm 10.6.0. SQLite by default, PostgreSQL optional. |

<details>
<summary><strong>Choose the right package</strong></summary>

### Download and install

| Option | Download file | Who it's for |
| --- | --- | --- |
| Windows installer | `Biz-Novel-Studio-<version>-setup-x64.exe` | Long-term use; follow the install wizard |
| Windows portable | `Biz-Novel-Studio-<version>-portable-x64.exe` | Run directly from a standalone folder |
| macOS installer | `Biz-Novel-Studio-<version>-mac-arm64.dmg` / `mac-x64.dmg` | Apple Silicon (M-series) → `arm64`; Intel Mac → `x64` |
| Linux portable | `Biz-Novel-Studio-<version>-linux-x86_64.AppImage` | Linux desktop users; make it executable and run |

[First launch on macOS, data folders and backups](https://biznovelstudio.com/en/installation)

</details>

### Write your first stretch of prose with V2

1. **Connect one model.** Enter your provider's API key or connect to local Ollama. Run the plain text and structured output checks. You can start without a vector database.
2. **Choose a direction.** Select **Write a novel with AI Director** on the home screen or **Start with AI Auto Director** in the novel list. Describe a scene you would love to read. Compare the suggestions or [try the scene in different voices](#trial-write-a-scene-before-committing).
3. **Read chapter one first.** Set both ends of the range to chapter 1. Choose stage approvals to review the plan as it develops. Read the saved chapter and check [AI usage](#how-to-read-ai-usage) before selecting the next batch.

[Installation](./docs/public/installation.md) · [Model setup](https://biznovelstudio.com/en/model-configuration) · [First chapter guide](https://biznovelstudio.com/en/quickstart) · [Troubleshooting](./docs/public/troubleshooting.md)

### Write a complete short story

Choose **Create short story**, enter an idea, pick a direction and approve the length. The short story workflow produces a continuous draft for review, revision and export. It supports a target range of 3,000–30,000 characters for Chinese stories. Expanding a story into a novel creates a separate project and keeps the original. [Short story guide](https://biznovelstudio.com/en/features/short-story)

### Models, data and delivery

- **Which models can I use?** Connect providers such as DeepSeek, an OpenAI-compatible API or local Ollama. Test text and structured output before assigning models by task.
- **Where does the manuscript live?** Desktop projects live in the local data directory. A self-hosted deployment uses the configured database. Cloud models receive the text sent for each request.
- **Do I need Qdrant?** No. Start with RAG disabled. Set up Qdrant and an embedding model when you want vector retrieval.
- **Can I take the manuscript with me?** Export TXT or a ZIP of chapters. To move your whole desktop workspace, use a full backup as well.
- **What is the license?** [AGPL-3.0-only](./LICENSE). See [NOTICE](./NOTICE) for additional terms.

## What it can do today

| Writing task | What you can do | Tools |
| --- | --- | --- |
| Find a premise | Explore trends or talk through a protagonist, conflict, title and opening hook | [Market Radar](./docs/public/modules/market-radar.md) · [Start a book](./docs/public/modules/novels.md) |
| Use an existing outline | Edit the structure, volumes and chapters, review suggested changes and start a book from the result | [Outline workspace](https://biznovelstudio.com/en/features/outline-workbench) |
| Study a reference book | Analyze structure, pacing, characters and prose with links back to the source passages | [Book analysis](./docs/public/modules/book-analysis.md) |
| Write a serial | Plan volumes, assign chapter goals and draft and review the selected range | [AI Director V2](#how-director-v2-works) |
| Keep track of the cast and world | Check relationships, factions, locations and world rules. Adapt reusable profiles within each novel | [Character library](./docs/public/modules/character-library.md) · [Worldbuilding](./docs/public/modules/world-sample-library.md) |
| Follow a thread across chapters | Trace the setup and payoff of a clue, who holds an item and who knows about it | [Foreshadowing](#foreshadowing-management) · [AI book editor](./docs/wiki/workflows/director-v2-book-edit-agent.md) |
| Keep a distinctive voice | Save perspective and tone, flag stock phrases and choose between warnings and local revisions | [Style engine](./docs/public/modules/style-engine.md) · [Anti-AI rules](./docs/public/modules/anti-ai-rules.md) |
| Write with research | Retrieve relevant notes and reference material with optional retrieval-augmented generation (RAG) | [Knowledge base](./docs/public/modules/knowledge-base.md) |
| Discuss the next scene | Talk through plot choices, plan a revision and use writing tools in context | [Creative Hub](./docs/public/modules/creative-hub.md) |
| Choose models by task | Assign primary and fallback models to planning, drafting, review and analysis | [Model settings](./docs/public/modules/system-settings.md) · [Model routing](./docs/public/modules/model-routing.md) |
| Check progress and usage | Follow live steps and inspect recorded calls by book, chapter and model | [Run records](./docs/public/modules/task-center.md) · [AI usage](#how-to-read-ai-usage) |
| Deliver a manuscript | Locate issues by chapter, confirm the final text and export a single TXT or a ZIP of chapters | [Review and export](https://biznovelstudio.com/en/features/novels) |
| Adapt a novel | Turn chapters and character material into storyboards, visual references and short drama material | [Comics](./docs/public/modules/comic-workspace.md) · [Short drama](./docs/public/modules/short-drama-workspace.md) |

## The author stays in control

**Before starting a book**, compare first and third person in the same scene. The voice you choose can carry into the novel. The sample stays outside chapter one.

**While revising**, choose how closely new chapters should follow the book's writing guidelines. Compare any full-chapter rewrite against the original before accepting. Locked final chapters block full rewrites.

**Before export**, inspect the paragraphs and sentences flagged during the final review. Accept individual replacements or keep your wording. If the manuscript changes after approval, confirm it again before exporting.

<details>
<summary>Manuscript protection, concurrent edits and snapshot recovery</summary>

The following protections are available on beta. Check the [notes for your desktop release](./docs/releases/release-notes.md) to see which are included.

- Preview chapters affected by deletions or clearing text. If a different window saves a newer draft, review a fresh preview.
- Writing, sync and recovery check manual edits and locks. Preview the effects of a snapshot restore and keep a backup. Locked chapters are skipped.
- Review dependencies before accepting part of a proposed change to the book.
- Accept or ignore suggestions from a character conversation and check the relevant passages in later chapters.

</details>

## How Director V2 works

[Compare modes](https://biznovelstudio.com/en/features/auto-director) · [AI usage](#how-to-read-ai-usage) · [Pause and recovery](#when-it-pauses-or-errors)

| Mode | Best for | When control returns to you |
| --- | --- | --- |
| **Fully automatic** | Reading a batch once the direction is clear | Director plans, drafts, reviews and saves. It stops at the end of the authorized range. |
| **Stage approvals** | Checking characters and volume plans as they develop | Review saved results at each approval point and the prose at the end of the batch. |

### How to read AI usage

Open AI Usage from the bookshelf or the book header. Filter recorded calls by chapter, step, provider or model. Planning, drafting, review, revision and note updates can all incur charges. The app includes no cloud credits. Check your provider's bill for actual fees.

### Token caching and call optimization

Total tokens equal input plus output. Cache hits are part of the input count. Repeated instructions and stable reference material can share a prefix. Provider reporting varies, and missing cache statistics remain unknown.

With default settings, a new task starts with **200,000 tokens per chapter**. One automatic increase is possible when conditions allow. This allowance does not cap spending on the whole book. [Usage accounting](./docs/wiki/workflows/novel-ai-usage.md) · [Budget definitions](./shared/types/director/chapterBudget.ts)

### When it pauses or errors

By default, local quality issues become chapter reminders and drafting continues. In quality-first mode, the system can wait for your review after saving a chapter. If replanning, a model failure or a usage limit pauses the run, open the book's Director for the reason and recovery options. Run records link back to the workspace where you can resume.

[FAQ](./docs/public/faq.md) · [Troubleshooting](./docs/public/troubleshooting.md) · [Run records](./docs/public/modules/task-center.md)

### Legacy Director mode (V1) compatibility

New books use Director V2 when available. V1 retains the staged workspace for existing projects. Finish the active run before switching versions. Drafts and history remain available. Switching does not automatically start generation or resume a run from the other version. Short stories use a separate workflow.

## Feature preview

Choose a task to see its workspace. Some captures use the Chinese interface. Examples span releases, so labels may vary.

### Chapter editor

Select the second paragraph and tell the AI, “Keep the clocks stopped at different times. Cut the simile.” You can revisit earlier versions and lock the chapter when you’re happy with it.

[![Chapter editor with chapter notes on the left, the manuscript in the middle and AI revision instructions on the right](./images/readme/studio-editor-en.webp)](./mintlify-docs/images/36-chapter-edit-6b3c6f.png)

### Trial-write a scene before committing

Try different viewpoints, tones and pacing on the same scene before committing to the voice of the book.

![Compare trial scenes before creating a book](./images/readme/trial-scene.webp)

<details>
<summary><strong>Getting started · From premise to volume outline</strong></summary>

### Start a book in one sentence

Describe the premise and compare possible directions.

![Start a book in one sentence](./mintlify-docs/images/en/07-auto-director.png)

### AI dialogue book opening

Discuss the characters and central conflict while the title, premise and opening take shape alongside the conversation.

![AI dialogue book opening](./images/readme/ai-dialogue-opening.webp)

### Outline workspace

Review characters, volumes and chapters, then choose which outline edits to accept.

![Outline workspace](./images/readme/outline-workspace.webp)

### Book info and whole-book goal

See the target length, volume structure, intended audience and ending.

![Book info and whole-book goal](./images/readme/director-book-goal.webp)

### Volume outline and chapter segments

| The volume arc | Beats for each group of chapters |
| --- | --- |
| ![The volume arc](./images/readme/volume-outline.webp) | ![Beats for each group of chapters](./images/readme/chapter-segment.webp) |

### Creation flow

[See stage outputs and model calls](./images/readme/creation-flow.webp) · [Bookshelf and reminders](./mintlify-docs/images/en/01-home.png)

![AI Director planning stages and selected chapter range](./images/readme/creation-flow.webp)

![Continue a book from the home screen](./mintlify-docs/images/en/01-home.png)

</details>

<details>
<summary><strong>Continuity · Cast, world map, payoffs and revision</strong></summary>

### Character relationship graph

[Filter the graph by character, tension or phase](./images/readme/character-graph.webp)

### World map and faction graph

Check locations, routes and factions together.

![World map and faction graph](./images/readme/world-map.webp)

### Foreshadowing management

[Inspect how each clue is set up, hinted at and resolved](./images/readme/foreshadowing.webp)

### Character profile and AI book editor

Review a character’s current state alongside proposed changes.

![Character profile and AI book editor](./images/readme/character-ai-editor.webp)

</details>

<details>
<summary><strong>Reference books · Analysis, style controls and model assignments</strong></summary>

### Book analysis

Check the passages behind each observation about structure and voice.

![Analysis with source evidence](./mintlify-docs/images/en/11-book-analysis.png)

### Writing-style engine and anti-AI rules

| Style to keep | Phrasing to avoid |
| --- | --- |
| ![Style engine](./mintlify-docs/images/en/29-style-engine.png) | ![Anti-AI rules](./mintlify-docs/images/en/20-anti-ai-rules.png) |

### Model routing

Use different models for planning, drafting, review or analysis.

![Model routing](./mintlify-docs/images/en/22-model-routes.png)

</details>

## What's new

**v0.9.15** adds a choice of writing modes for each book, editable samples without a key, and improvements to chapter continuity, payoff tracking and recovery.

<details>
<summary><strong>v0.9.15 release notes and community acknowledgments</strong></summary>

### 2027-01-01 · v0.9.15

This release strengthens long-form Director V2 stability, creative freedom in prose generation, and everyday usability: adding a per-book prose prompt constraint mode toggle, a keyless editable online demo sandbox, and tighter cross-chapter continuity and length-repair handling, alongside over 20 targeted fixes across Director execution, payoff ledgers, revision diagnosis, read-only exports, Kimi connectivity, and request-scoped model selection.

#### New

- **Per-book prose prompt mode toggle**: Switch each novel between "Strict Guardrails" (standard) and "Free Creation" (light constraints) from Book Settings or the Director V2 Overview (existing novels keep Strict mode by default). Free Creation removes default commercial tropes, forced resistance/turn/cliffhanger templates, and micro-punctuation constraints during drafting, acceptance, and repair while continuing to enforce established facts, character hard facts, epistemic boundaries, completed milestones, and author red lines for newly drafted chapters.

#### Improvements

- **Cross-chapter continuity and prose production loop**: Strengthened one-way timeline progression, character location/prop continuity, and anti-filler discipline across planning, drafting, and repair; automatically saves pre-prose stage snapshots before chapter batch generation for safe comparison and rollback.
- **Keyless online demo sandbox & Market Radar timeouts**: Upgraded the public online demo into a keyless editable sandbox preloaded with a complete sample novel for browsing and editing without API keys; raised Market Radar default stream idle timeout to 8 minutes with a 15-minute per-request upper bound.

#### Fixes

- **Director V2 execution and budget stability**: Fixed infinite pause loops on legacy chapters missing full execution contracts, structured-output length truncation stalls (now retrying once with thinking disabled and raised output budget plus direct links to Model Routing), undersized single-chapter budget recommendations causing back-to-back pauses, shared review retry budgets starving candidate re-verification after repairs, and zeroed step token telemetry.
- **Payoff ledger and chapter planning**: Fixed in-window payoffs never emitting explicit `payoff`/`partial_reveal` directives, far-future payoffs cluttering active obligations, overlapping `requiredPayoffTouches` vs. `canDefer` buckets, forbidden reveals appearing as required touches, `paid_off` payoffs regressing in later chapters, dropped planning quality feedback, over-hard-max chapters taking patch repair instead of whole-chapter compression, and false punctuation degradation flags on normal Chinese words.
- **Revision diagnosis and request-scoped model selection**: Moved chapter editor diagnosis to the `review` model route with persistent content-hash caching and manual refresh to eliminate 85–167s synchronous stalls; ensured Market Radar, continuation, polishing, title generation, comparative study/recheck, full-book review, and assistant history compression follow the writing model selected when initiated while preserving saved batch targets.
- **Kimi connectivity and everyday fixes**: Fixed 404 errors on built-in Kimi (`api.moonshot.cn/v1`) by stopping Anthropic `/v1/messages` probes on OpenAI-only endpoints, auto-correcting saved mismatched protocols, updating built-in defaults to active Kimi K3 models, and surfacing specific 404 diagnostics; fixed missing short-story export prose, read-only export token leakage, fabricated quality score `20` on unassessed novels, bookshelf status counts, short-story edit route leaks, malformed JSON 502 mapping, duplicate offline toasts, 120-char title/search validation, rapid double-submit on novel creation, and comic export path traversal checks.

#### Acknowledgments

- Thanks to @changanchang for merged PRs #769 (making Market Radar and writing tasks honor the writing model selected when initiated) and #771 (planning the CLI, MCP, and visual workbench roadmap), as well as PR #770 (absorbed via #772 to improve Market Radar background analysis wait limits and long idle stream timeouts).
- Thanks to @juhuakaipingagier for thorough reproductions and root-cause analyses driving 22 core fixes across exports and workspace reliability (#742–#747, #749–#751, #757–#758), Director V2 structured truncation retries and chapter budget recommendations (#753–#755), and execution-contract readiness, revision diagnosis caching, step token telemetry, payoff ledger consistency, and per-check review retry budgets (#760–#767).
- Thanks to @hanki526 for reporting the built-in Kimi 404 connectivity issue (#774), helping drive OpenAI-only protocol auto-correction, Kimi K3 model defaults, and actionable 404 diagnostics, and for feedback on discoverability of default chapter length settings (#773).

</details>

[Full release history](docs/releases/release-notes.md) · [Character feature plan](docs/plans/character-system-upgrade-plan.md) · [Published desktop installers](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

<details>
<summary><strong>Desktop package and tag history</strong></summary>

Check GitHub Releases for **v0.9.15** availability on each platform. `v0.9.14` was tagged but its release check stopped before publishing so it has no installers; `v0.9.13` provides complete five-platform installers; `v0.9.12` was tagged but its release check stopped before publishing so it has no installers; `v0.9.11`, `v0.9.10`, `v0.9.9`, `v0.9.8`, `v0.9.7`, `v0.9.6`, `v0.9.5`, `v0.9.4`, `v0.9.3`, `v0.9.2`, `v0.9.1`, `v0.9.0`, `v0.8.14`, `v0.8.13`, `v0.8.12`, `v0.8.11`, `v0.8.10`, `v0.8.9`, `v0.8.8`, `v0.8.7`, and `v0.8.6` all provide complete five-platform installers, as does `v0.8.5`; `v0.8.4` lacks a Windows build, `v0.8.3` was tagged but its packaging failed so it has no installers, and the annotated `v0.8.2` tag does not correspond to a downloadable release either. See the [full release history](docs/releases/release-notes.md) for features and credits. Development features need to be verified in a source environment.

</details>

## Sponsors and support

Thanks to the following sponsors for supporting this project:

<p align="center">
  <a href="https://www.blacksmith.sh/"><img src="./assets/sponsors/blacksmith-powered.png" alt="CI powered by Blacksmith" height="72" /></a>
  <a href="https://dartnode.com"><img src="./assets/sponsors/dartnode-powered.png" alt="Powered by DartNode" height="72" /></a>
  <a href="https://www.vultr.com/"><img src="./assets/sponsors/vultr.svg" alt="Powered by Vultr" height="72" /></a>
  <a href="https://cubepath.com"><img src="./assets/sponsors/cubepath.png" alt="Infrastructure sponsored by CubePath" height="56" /></a>
</p>

<p align="center">This project is tested with <a href="https://www.browserstack.com/">BrowserStack</a>. Documentation powered by <a href="https://mintlify.com">Mintlify</a>. Hosting sponsored by <a href="https://www.simafri.com/en/managed-vps/">Simafri</a> (managed VPS).</p>

<!-- Verified on DartNode: DNOS-0F4D2E99 -->

## The creation chain, from idea to chapter

AI Director V2 breaks the book plan into volumes, near-term chapters and scene tasks. Three handoffs in the agent workflow carry story facts from one chapter into the next.

| Stage | Material in use | What the author can inspect |
| --- | --- | --- |
| Before drafting | Chapter goals, events so far, current character state, disclosure limits and optional retrieval | The next development, world rules and pending clues |
| Draft and review | Scene plan, style rules, draft and review findings | Chapter text, local revisions and remaining issues |
| After saving | Retained draft, character changes, possessions and clues | Updated records that can inform the next chapter |

V1 and V2 keep separate orchestration and recovery state while sharing chapter production. Start with the [V2 entry point](./server/src/modules/director/index.ts), [chapter workflow](./docs/wiki/workflows/chapter-production-chain.md), [context and RAG](./docs/wiki/rag/knowledge-and-context-assembly.md) and [prompt registry](./server/src/prompting/README.md).

<details>
<summary><strong>Full workflow · How the world, characters, style and retrieval inform each chapter</strong></summary>

```mermaid
flowchart TB
    subgraph Planning[Book creation and per-book planning]
        IDEA[Idea and story direction] --> CONTRACT[Per-book creative contract]
        CONTRACT -->|Prepare as the genre needs| WORLD[Book world · rules and stage]
        WORLD --> CHARACTERS[Book characters · goals and relationships]
        CHARACTERS --> PLAN[Volume outline and near-term chapter plan]
    end

    subgraph Assets[Optional external assets and expression rules]
        REFERENCE[Reference work · book analysis results]
        WORLD_LIBRARY[External worlds · world sample library]
        CHARACTER_LIBRARY[External characters · base character library]
        STYLE_LIBRARY[Writing-style engine · style assets]
        ANTI_AI[De-AI · anti-AI rules]
        KNOWLEDGE[Knowledge base · reference material]
        RULES[Active style and expression rules for this book]
    end

    subgraph Production[Chapter production and continuous writing]
        RANGE[Authorized prose range] --> CONTEXT[Assemble this chapter's context]
        CONTEXT --> DRAFT[Prose generation]
        DRAFT --> REVIEW[Chapter review]
        REVIEW -->|Pass, or keep reminders per policy| SAVE[Save prose and review results]
        REVIEW -->|Fix allowed by policy| PATCH[Local revision within budget]
        PATCH --> RECHECK[Re-verify and choose the kept draft]
        RECHECK --> SAVE
        SAVE --> STATE[Sync character · resource · foreshadowing state]
        STATE -->|Range complete| RESULT[Review results and quality reminders]
        STATE -->|Continue within authorized range| CONTEXT
    end

    PLAN --> RANGE
    RESULT -->|Choose next batch| PLAN
    REFERENCE -.->|Reference structure and characters| CONTRACT
    REFERENCE -.->|Extract voice and technique| STYLE_LIBRARY
    REFERENCE -.->|Distill reference material| KNOWLEDGE
    WORLD_LIBRARY -.->|Import as a per-book copy| WORLD
    CHARACTER_LIBRARY -.->|Import and adapt to this book| CHARACTERS
    STYLE_LIBRARY -.->|Bind this book's style| RULES
    ANTI_AI -.->|Global baseline and style-specific rules| RULES
    WORLD -.->|World rules and secrecy boundaries| CONTEXT
    CHARACTERS -.->|Character facts and current state| CONTEXT
    KNOWLEDGE -.->|Recall as needed| PLAN
    KNOWLEDGE -.->|Recall as needed| CONTEXT
    RULES -.->|Generation follows expression constraints| CONTEXT
    RULES -.->|Specialized checks enabled per settings| REVIEW
    RULES -.->|Revision follows rules and permissions| PATCH
```

</details>

<details>
<summary><strong>View the production-chain and interaction architecture diagrams</strong></summary>

![Long-form generation capability support diagram](./images/流程图.svg)

[![AI Director interaction architecture diagram](./docs/architecture/diagram.webp)](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/architecture/auto-director-idea-to-novel.detailed.workflow.html)

[Open the interactive architecture diagram](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/architecture/auto-director-idea-to-novel.detailed.workflow.html) · [Diagram source data](./docs/architecture/auto-director-idea-to-novel.detailed.workflow.json)

The interactive diagram was generated with [Archify](https://github.com/tt-a1i/archify) and shows the product production chain in detail; for V2's independent run and recovery rules, see the [developer wiki](./docs/wiki/workflows/director-version-isolation.md).

</details>

## Documentation

| What you want to know | Start here |
| --- | --- |
| Download, model preparation, and first launch | [Installation and preparation](./docs/public/installation.md) · [Model settings](./docs/public/modules/system-settings.md) |
| First V2 creation and mode selection | [Quick start above](#quick-start) · [How V2 works](#how-director-v2-works) |
| Short-story generation and later edits | [Short-story workflow](#write-a-complete-short-story) · [Short-story workflow developer notes](./docs/wiki/workflows/creation-studio-short-story.md) |
| Token cache optimization and usage statistics | [Caching and call optimization](#token-caching-and-call-optimization) · [Reading AI usage](#how-to-read-ai-usage) |
| The legacy V1 staged creation path | [First-novel walkthrough](./docs/public/playbook/first-novel-walkthrough.md) · [AI Director stage panorama](./docs/public/flow/auto-director-pipeline.md) |
| Maintaining style, characters, and material | [Writing-style engine](./docs/public/modules/style-engine.md) · [Character library](./docs/public/modules/character-library.md) · [Knowledge base](./docs/public/modules/knowledge-base.md) |
| Task failures and recovery | [Troubleshooting](./docs/public/troubleshooting.md) · [Run records](./docs/public/modules/task-center.md) · [V1 stage-by-stage recovery](./docs/public/playbook/recovery-by-phase.md) |
| Principles, module boundaries, and development conventions | [Developer wiki](./docs/wiki/README.md) · [Documentation index](./docs/README.md) · [Collaboration rules](./AGENTS.md) |
| Release history and roadmap | [Full release history](./docs/releases/release-notes.md) · [Current roadmap](./TASK.md) |

[English docs](https://biznovelstudio.com/en) · [Documentation index for agents (Chinese)](https://biznovelstudio.com/llms.txt) · [Quick start in Markdown](https://biznovelstudio.com/en/quickstart.md) · [Director in Markdown](https://biznovelstudio.com/en/features/auto-director.md) · [Architecture](https://biznovelstudio.com/en/developers/architecture) · [GitHub Pages](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/)

## Run from source

### Requirements

| Item | Requirement |
| --- | --- |
| Node.js | `^24.0.0`, matching the root `package.json` |
| pnpm | `>=10.6.0`; the repository declares `pnpm@10.6.0` |
| Text model | At least one working API configuration; can be filled in after startup |
| Database | Local SQLite by default; PostgreSQL via server configuration |
| Knowledge-base retrieval | Optional Qdrant and embedding model; not a prerequisite for first writing |

### Install and start

```bash
git clone https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant.git
cd AI-Novel-Writing-Assistant
pnpm install
```

Copy the server config file — pick the line for your terminal:

```powershell
# Windows PowerShell
if (-not (Test-Path -LiteralPath server/.env)) { Copy-Item -LiteralPath server/.env.example -Destination server/.env }
```

```bash
# macOS / Linux
test -e server/.env || cp server/.env.example server/.env
```

Confirm in `server/.env`:

```env
# V1/V2 choice is offered by default; set to false to temporarily disable V2
DIRECTOR_NEXT_ENABLED=true

# Disable retrieval until Qdrant is configured, and get writing working first
RAG_ENABLED=false
```

Then start from the repository root:

```bash
pnpm dev
```

The frontend defaults to `http://localhost:5173` and the server to `http://localhost:3000`. The first development startup prepares the Prisma Client and database schema, so manual database commands are usually unnecessary; to connect an existing database, verify the configuration and keep a backup first. After startup, open system settings to configure and test your model.

Web development accesses the server through Vite's same-origin `/api` proxy by default, so same-machine and LAN access usually needs no `client/.env`. Only set `VITE_API_BASE_URL` when frontend and backend are deployed separately or another server must be specified.

<details>
<summary><strong>Commands for tests, builds and desktop development</strong></summary>

### Common commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start the shared package, server, and web client |
| `pnpm dev:desktop` | Start the desktop development environment; prepares the Electron runtime on first use |
| `pnpm dev:site` | Preview the public intro and documentation site |
| `pnpm build` | Build the shared package, server, and web client |
| `pnpm typecheck` | Type-check the shared package, server, client, and desktop |
| `pnpm verify:delivery` | Run the same build, contract checks, and isolated API tests as the PR workflow |
| `pnpm test:e2e` | Build and run HTTP end-to-end tests without a running server or model credentials |
| `pnpm test` | Run the server's fast tests |
| `pnpm test:client` | Run client tests |
| `pnpm check:docs-manifest` | Check the public documentation manifest and stage descriptions |

The [root package.json](./package.json) is authoritative for the full command list; see the [backend testing notes](./docs/architecture/testing.md) for test scope and isolation rules.

</details>


<details>
<summary><strong>Advanced: environment variables, knowledge base, and install troubleshooting</strong></summary>

### Where config files live

- The server reads `server/.env`; the frontend reads `client/.env` or `client/.env.local`.
- The root `.env.example` is an overview and does not replace per-package config.
- API keys and models can be saved in system settings; model routing configures planning, prose, review, and book analysis separately.
- The default SQLite connection is `file:./dev.db`; where existing data lives depends on the actual runtime configuration, and desktop and source data directories differ.

### Running frontend and backend separately

If the frontend needs to connect to an API on another machine, fill in `client/.env`:

```env
VITE_API_BASE_URL=http://your-server:3000/api
```

Restart the frontend after changing Vite environment variables. For server port, bind address, and CORS configuration, see [server/.env.example](./server/.env.example); production web deployments also need access boundaries set for the actual domain.

### Enabling knowledge-base retrieval

Prepare a Qdrant address and credentials, and configure `server/.env`:

```env
RAG_ENABLED=true
QDRANT_URL=http://127.0.0.1:6333
QDRANT_API_KEY=
```

Replace the address and credentials for a remote instance. After startup, configure the embedding model and collection under "Knowledge base → Vector settings", then import and index material. [Knowledge base guide](./docs/public/modules/knowledge-base.md)

### Install hangs or desktop runtime not prepared

First check Node version and package-manager configuration:

```bash
node -v
pnpm -v
pnpm config get script-shell
npm config get script-shell
```

If `script-shell` is configured as `cmd.exe /k`, install scripts may stall at an interactive prompt; remove that custom setting, reopen the terminal, and install again. Desktop development downloads the Electron runtime on first use; if the network is unavailable, sort out proxy or mirror first, or run `pnpm run prepare:desktop-runtime` separately.

</details>

## Tech stack and architecture

[AI-Novel-Writing-Assistant](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant) is the source repository for Biz Novel Studio. The Electron desktop app and the self-hosted web app share the TypeScript writing services.

| Layer | Main technologies |
| --- | --- |
| Client | React 19, Vite, TypeScript, TanStack Query, Plate |
| Server | Express 5, Prisma, Zod |
| AI and tool orchestration | LangChain, LangGraph, product-level Prompt Registry |
| Desktop | Electron |
| Data and retrieval | SQLite / PostgreSQL, Qdrant |
| Project organization | pnpm workspace |

```text
client/   Web UI, novel workspace, and Director console
server/   API, model calls, Director, and chapter production
shared/   Shared frontend/backend types and runtime contracts
desktop/  Electron shell, desktop runtime, and packaging
site/     Public intro site and documentation navigation
docs/     User docs, developer wiki, design, and release records
scripts/  Startup, verification, and engineering scripts
images/   Feature previews and documentation screenshots
```

The V2 kernel lives in `server/src/modules/director/`, with business capabilities integrated at the application layer; legacy V1 keeps its own orchestration module. Both share saved novel assets and low-level chapter capabilities, while tasks, recovery, and version ownership are managed independently. [Version isolation rules](./docs/wiki/workflows/director-version-isolation.md) · [Module boundaries](./docs/wiki/architecture/module-boundaries.md) · [Chapter production chain](./docs/wiki/workflows/chapter-production-chain.md)

## Related projects

### Writing in your agent tool · Ani Book Skill

[Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill) is a separate companion for Codex, Claude Code and Gemini CLI. Work with local Markdown and YAML files to start or resume a novel, trace clues and revise in English or Chinese.

## Contributing

Feedback via [Issues](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues) and Pull Requests are welcome. Current priorities: continuous generation and recovery, first-book onboarding, long-form consistency, and traceable model usage. Including your version, selected Director and mode, steps to reproduce, and relevant logs makes issues much easier to locate.

Before contributing, read [CONTRIBUTING.md](./CONTRIBUTING.md) and [CLA.md](./CLA.md), and declare third-party code, assets, and their licenses. Thanks to everyone who tests, suggests, and submits fixes, and to contributor [@ystyleb](https://github.com/ystyleb).

### Friendly links

<p align="center">
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX%20DO-Community-FDD835?style=flat-square&amp;labelColor=222" alt="LINUX DO community" /></a>
</p>

<p align="center">
  <a href="https://linux.do/"><strong>LINUX DO</strong></a>
  ·
  <a href="https://linux.do/t/topic/2738271">Project discussion thread</a>
</p>

### Community and support

To talk about writing experience, the AI Director, or project development, scan the code to join the QQ group **Ai创作交流群 (QQ group: 238609090; Chinese community)**. If the studio helps you, support for continued development and maintenance is also welcome.

| QQ community group | Support the project (Alipay) |
| --- | --- |
| <img src="./images/群2.png" alt="QQ group QR code" width="240" /> | <img src="./images/c838dd8eb412d6fde536b2a43f53e95.jpg" alt="Alipay support QR code" width="240" /> |

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=ExplosiveCoderflome/AI-Novel-Writing-Assistant&type=Date)](https://star-history.com/#ExplosiveCoderflome/AI-Novel-Writing-Assistant&Date)

## License

This project is licensed by default under [GNU AGPL-3.0-only](./LICENSE), with additional terms (attribution, modified-version identification, trademarks) in [NOTICE](./NOTICE).

- Comply with AGPL-3.0 and you may use it for free, including commercially. If you offer a modified version as a network service, you must publish the modified source to its users and keep the attribution NOTICE requires.
- New contributions are submitted under [CLA.md](./CLA.md) by default and distributed with the project under AGPL-3.0-only.

[Contributing and licensing](./CONTRIBUTING.md)
