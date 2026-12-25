<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio icon" width="88" height="88" />
</p>

<h1 align="center">AI Novel Writing Assistant</h1>
<p align="center"><strong>Biz Novel Studio · Decide the ending first, then write toward it chapter by chapter</strong></p>
<p align="center">Director V2 plans the book goal, volume outline and ending at creation time, then produces<br/>chapters within the range you authorize. Planted threads carry payoff deadlines,<br/>and text you wrote by hand is never quietly overwritten.</p>

<p align="center"><a href="README.md">简体中文</a> | English</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/badge/Download-Windows%20%7C%20macOS%20%7C%20Linux-17556b?style=for-the-badge" alt="Download desktop app" /></a>
  <a href="https://demo.biznovelstudio.com"><img src="https://img.shields.io/badge/Live%20demo-No%20install-2e7d6b?style=for-the-badge" alt="Live demo" /></a>
</p>

<p align="center">
  <a href="https://biznovelstudio.com">Website &amp; docs</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#feature-preview">Feature preview</a> ·
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues">Issues</a>
</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/github/v/release/ExplosiveCoderflome/AI-Novel-Writing-Assistant?style=flat-square&amp;label=Latest&amp;color=17556b" alt="Latest release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-17556b?style=flat-square" alt="AGPL-3.0 license" /></a>
</p>
<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>


Download the desktop app and start writing — no Docker, no runtime setup. Bring your own model API keys; manuscripts and story data stay on your machine. Built for first-time novelists, with a full director workspace for authors who want finer control.

![Home: continue your book, track progress, open the director workspace](./mintlify-docs/images/en/01-home.png)

## What a planned book actually looks like

Below is a real book planned end to end in Director V2: a 200-chapter family-drama web novel, about 3,000 Chinese characters per chapter, roughly 600k characters in total. The plan is not a one-line outline — all four volumes were laid out to the ending before any prose was written:

| Volume | Arc |
| --- | --- |
| Vol. 1 · Turning the tables | Refuses the neighbor who drained him, earns a name with his cooking |
| Vol. 2 · Building leverage | Workplace reputation while quietly collecting evidence |
| Vol. 3 · Settling accounts | Public confrontation; the courtyard picks sides |
| Vol. 4 · A life of his own | Family and career threads close together |

Volume 1 is further split into 7 pacing segments with explicit chapter ranges (chapters 1–5, 6–14, 15–22, 23–30, 31–40, 41–46, 47–50). All 7 planning stages completed before chapters 1–3 were drafted.

Foreshadowing is booked during planning, too. This book carries 5 registered promises, each with a status and a payoff window — for example, the opening refusal and first cooking showcase must pay off in chapters 1–3, and the first reputation payoff with the heroine's shift from probing toactively seeking him out in chapters 4–10. Which promise is due, and where the evidence sits in the text, is always one look away — it does not depend on the model remembering.

## Why this studio

### The ending is decided at creation, not improvised

Director V2 settles genre, chapter count, book goal and ending up front, then plans down to volumes, pacing segments and the plot points each segment must pay off. You authorize a range; it completes planning, prose, review and saving inside that range, then stops for your next decision.

![Director V2 book goal: 200 chapters, 4 volumes, ~600k characters, planning 7/7 stages complete](./images/readme/director-book-goal.webp)

### Your manuscript, your call

Handwritten and locked chapters are guarded against silent overwrites from generation, sync or restore. Deletions list their impact first and cannot run unconfirmed. Concurrent edits from another tab are blocked. Snapshot restores take an automatic backup. Ask AI to change a setting or later outline and it shows the cross-stage impact before anything applies — you choose what to adopt.

![Character profile with AI editor: review impact before changes apply](./images/readme/character-ai-editor.webp)

### Promises to the reader are kept on a ledger

Every planted thread has a status, a payoff window and source evidence. Character relationships, world factions and resources sync after each chapter and feed the next. The risk in long-form writing is rarely one weak chapter; it is early threads nobody picks up later. Here, every thread has a due date someone is watching.

![Foreshadowing ledger: status, payoff windows and evidence](./images/readme/foreshadowing.webp)

## How it differs

| | AI chat box | Chapter generators | Cloud writing platforms | This studio |
| --- | --- | --- | --- | --- |
| Whole-book planning | Chat memory | Chapter outlines | Outline tools | Book goal → volumes → pacing segments → chapter tasks, ending first |
| Long-form consistency | Forgets settings after dozens of chapters | Summaries & retrieval | In-platform libraries | Payoff windows; character and world state synced per chapter |
| Edit safety | Copy-paste by hand | Accept or reject candidates | Platform versioning | Handwriting guards, deletion previews, snapshots, impact previews |
| Data & cost | Chats stay on the platform | Mostly local | Manuscripts in the cloud, per-word or subscription pricing | Local data, bring your own models, free and open source |

## Quick start

1. **Download the desktop app** (Windows / macOS / Linux), or open the [live demo](https://demo.biznovelstudio.com) to look around first.
2. **Connect one model**: add a provider and API key in settings, run the connection test.
3. **Start from one sentence**: describe the story, pick a direction and a range, and Director V2 plans the book and writes the first chapters.

### Download and install

For everyday writing, the desktop app is recommended — no Node.js, pnpm, or manual server startup needed.

| Option | Download file | Who it's for |
| --- | --- | --- |
| Windows installer | `Biz-Novel-Studio-<version>-setup-x64.exe` | Long-term use; follow the install wizard |
| Windows portable | `Biz-Novel-Studio-<version>-portable-x64.exe` | Run directly from a standalone folder |
| macOS installer | `Biz-Novel-Studio-<version>-mac-arm64.dmg` / `mac-x64.dmg` | Apple Silicon (M-series) → `arm64`; Intel Mac → `x64` |
| Linux portable | `Biz-Novel-Studio-<version>-linux-x86_64.AppImage` | Linux desktop users; make it executable and run |

> **First launch on macOS**: current macOS builds use full ad-hoc signing and are not yet Apple Developer notarized. After dragging `Biz Novel Studio.app` into Applications, if the system says it cannot verify the developer or blocks opening, click **Open Anyway** in **System Settings → Privacy & Security**, or run the de-quarantine command once in Terminal before launching:
>
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Biz Novel Studio.app"
> ```

**[Go to the latest desktop download page →](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)**

### Choose a creation entry point

| What you want to write | Where to start |
| --- | --- |
| A long-form novel advanced continuously | "AI Director book creation" on the novel list or home page; new books default to Director V2 |
| A short story read in one sitting, with a complete ending | "Create short story" on the novel list or home page; AI works out direction and length |
| A new book modeled on a reference work | Finish a book analysis first, then enter creation from "Write like a book" |

### Write your first stretch of prose with V2

1. **Configure a model.** In system settings, fill in the provider, API key, API base URL, and text model, and run the connection test; for first use, make sure one model works.
2. **Enter your idea.** Enter V2 from the novel creation entry point and describe your story idea. No idea yet? Browse trending genres first; with a reference work, start from a finished book analysis.
3. **Choose a direction.** Review the candidate plans and titles, pick what this book should become, then enter the book's Director console.
4. **Choose mode and range.** Pick fully automatic to let the AI keep going, or stage-by-stage confirmation to review stage results; submit a small stretch of chapters first to observe prose quality and usage.
5. **Review and continue.** Enable "Follow generation" to watch prose stream out. When the range finishes, check the saved chapters and choose the next stretch; if it pauses, read the reason and handle it from the book's Director console.

The writing-style engine, knowledge base, and advanced model routing can be configured gradually after your first stretch of prose works. [Installation and preparation](./docs/public/installation.md) · [Trending genre radar](./docs/public/modules/market-radar.md) · [Reference-based book creation](./docs/public/modules/book-analysis.md)

### Write a complete short story

Once a model is configured, open "Create short story", enter your idea, and let the AI recommend a direction and length; choose a direction and start generating. When adjusting length or creative direction, let the AI re-adapt the plan first, then confirm production.

Short stories are generated in internal segments but presented as continuous prose for reading and export; after drafting, the whole piece is reviewed with at most one necessary fix. You can edit directly, or request changes and confirm after checking the AI's edit scope. "Develop into a long-form novel" creates a new work and keeps the original short story. If a rewrite is interrupted, use "Continue editing"; to adjust structure, first "View adjustment plan", review it, then "Confirm and continue".

### How to read AI usage

Open **"AI Usage"** at the top of a V2 book or from the bookshelf: first look at the book's total recorded usage, then filter calls by chapter, step, provider, model, or status. Planning, prose, review, and revision can all consume tokens — do not judge cost by final prose length alone.

- **Total tokens = input tokens + output tokens.** Cache hits and misses are part of input; do not add them again.
- Cache statistics come from the provider; statistics a provider does not return show as unknown and must not be treated as zero. Fixed rules and stable material are easier to reuse; hit rates can vary when prose and chapter tasks change.
- The usage page covers recorded calls; unrecorded old history is not backfilled with estimates. Tokens are call counts; actual cost follows your provider's bill.

### When it pauses or errors

First check the pause reason in the book's Director console, then handle it in the corresponding workspace; to trace what happened, open "Run records" for status and provenance. Saved prose and task progress have separate boundaries — repeatedly clicking generate is no substitute for recovery.

[FAQ](./docs/public/faq.md) · [Troubleshooting](./docs/public/troubleshooting.md)

Advanced configuration for models, usage, and style can be enabled as needed during creation; see [model settings](./docs/public/modules/system-settings.md), [model routing](./docs/public/modules/model-routing.md), and the [project documentation site](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/) for details.


## On the road to 1.0

The current release is v0.9.10. The bar for 1.0 is not more features; it is making the three claims above hold up in real use: a stable whole-book planning pipeline with reliable recovery after pauses, author-control rules fully shipped in the release build, and public, checkable evidence of the foreshadowing ledger in a real long novel — plus a smooth path from download to first prose, clear installation and model setup, and complete docs in both languages. It ships when those standards are met, not by a date.

## Feature preview

The screenshots below follow one novel from book creation to full-book planning. Some director-workspace screens are shown in Chinese for now; the interface itself supports English.

### Start a book in one sentence

Write the story you want to read, and the AI turns it into selectable whole-book directions. You can also write in the spirit of a reference novel or start from a trending genre.

![One-sentence book creation: describe your story and get whole-book directions](./mintlify-docs/images/en/07-auto-director.png)

### AI dialogue book opening

Chat with the AI book-opening guide to turn a vague idea into a complete opening plan, with the title, core conflict, and opening hook generated live on the right.

![AI dialogue book opening: chat to shape the direction, plan generated live](./images/readme/ai-dialogue-opening.webp)

<details>
<summary><strong>Expand: trial scene, outline, and Director V2 planning</strong></summary>

### Trial-write a scene before committing

Preview 300–600 characters of voice and pacing before creating the book. The trial area is fully isolated and can be discarded at any time.

![Trial scene: test voice and pacing before starting the book](./images/readme/trial-scene.webp)

### Outline workspace

Master outline, volumes, chapters, and characters in one place; the outline assistant proposes revisions in chat, and nothing is written until you accept it.

![Outline workspace: master outline, volume/chapter tree, and assistant revisions](./images/readme/outline-workspace.webp)

### Book info and whole-book goal

Director V2 first locks in genre, story pattern, planned chapter count, whole-book goal, and ending direction; planning and writing then follow that agreement.

![Director V2 book info and whole-book goal](./images/readme/director-book-goal.webp)

### Volume outline and chapter segments

Each volume carries its story, reader expectations, and pacing segments; each segment breaks down into concrete chapters and must-deliver plot points.

| Volume outline | Segment goal |
| --- | --- |
| ![Volume outline: volume story, reader expectations, and pacing segments](./images/readme/volume-outline.webp) | ![Segment goal: plot direction, must-deliver points, and chapters](./images/readme/chapter-segment.webp) |

### Creation flow

Track real-time progress by creation stage, with each step's output and actual model-call records.

![Creation flow: stage progress, outputs, and model-call records](./images/readme/creation-flow.webp)

</details>

<details>
<summary><strong>Expand: characters, world, and foreshadowing</strong></summary>

### Character relationship graph

See every character and relationship in one graph, filtered by current character, high-tension links, or dynamic stage.

![Character relationship graph: roles, links, and dynamic stages](./images/readme/character-graph.webp)

### World map and faction graph

Places, routes, and faction relationships visualized; drag, zoom, or view full-screen.

![World map: faction graph, places, and routes](./images/readme/world-map.webp)

### Foreshadowing management

Foreshadowing tracked by state — planted, hinted, due, paid off — each with a payoff window and evidence source.

![Foreshadowing: state filters, payoff windows, and evidence](./images/readme/foreshadowing.webp)

### Character profile and AI book editor

Adjust settings, characters, and upcoming writing requirements in natural language; the AI shows the impact scope first and applies changes only after you confirm.

![Character profile with AI book editor: confirm before changes apply](./images/readme/character-ai-editor.webp)

</details>

<details>
<summary><strong>Expand: book analysis, writing style, and model configuration</strong></summary>

### Book analysis

Break a reference work into structured results — overview, plot structure, character system, thematic expression, style and technique — each conclusion backed by source evidence.

![Book analysis: structured analysis results with source evidence](./mintlify-docs/images/en/11-book-analysis.png)

### Writing-style engine and anti-AI rules

| Style assets | Expression rules |
| --- | --- |
| ![Writing-style engine: saved narrative style and rule summaries](./mintlify-docs/images/en/29-style-engine.png) | ![Anti-AI rules: less template feel, more character voice](./mintlify-docs/images/en/20-anti-ai-rules.png) |

### Model routing

Choose models and fallbacks per writing task, using your own API configuration.

![Model routing: choose models and fallbacks per writing task](./mintlify-docs/images/en/22-model-routes.png)

</details>

## Full feature list

| What you want to do | How the studio helps | Learn more |
| --- | --- | --- |
| Turn an idea into a book's direction | The AI Director works out genre, selling points, character goals, and candidate directions; you can also start from trending genres or a finished book analysis | [Novels and creation entry points](./docs/public/modules/novels.md) |
| Keep writing subsequent chapters | Director V2 advances near-term planning, chapter tasks, scenes, prose, review, and saving within the range you authorize | [How V2 works](#how-director-v2-works) |
| Write a complete short story | Go from idea and direction selection into 3,000–30,000-word short-story production, with continuous reading, editing, and export; you can also spin the story off into a long-form novel | [Short-story workflow](#write-a-complete-short-story) |
| Maintain one book's world and characters | Store the book's world, characters, relationships, and chapter state; view the world map and character relationship graph to support later writing | [World sample library](./docs/public/modules/world-sample-library.md) · [Character library](./docs/public/modules/character-library.md) |
| Control how your work reads | Writing-style assets and anti-AI rules take part in prose generation, review, and local revision, stripping the AI flavor; detection and auto-fixing follow each book's settings | [Writing-style engine](./docs/public/modules/style-engine.md) · [Anti-AI rules](./docs/public/modules/anti-ai-rules.md) |
| Learn from reference works and reuse material | Book analysis breaks down structure, characters, and style with traceable source evidence; results can feed the knowledge base, style assets, or reference-based book creation | [Book analysis workbench](./docs/public/modules/book-analysis.md) |
| Put long-term material to work in writing | Knowledge base and RAG retrieval recall relevant material and assemble chapter context together with the book's world, characters, and style | [Knowledge base](./docs/public/modules/knowledge-base.md) |
| See what the AI is doing and what it costs | AI Live shows execution as it happens and reconnects after drops; the V2 per-novel usage page shows recorded call costs; run records show progress and provenance | [Run records](./docs/public/modules/task-center.md) · [Reading usage](#how-to-read-ai-usage) |
| Cut repeated costs in continuous writing | Stable material and dynamic plot are organized separately, keeping a reusable input prefix and reducing duplicate review under identical conditions | [Token caching and call optimization](#token-caching-and-call-optimization) |
| Use the right model for each task | Configure providers, connection tests, and model routing in the UI; pick separate models for planning, prose, review, and book analysis | [Model settings](./docs/public/modules/system-settings.md) · [Model routing](./docs/public/modules/model-routing.md) |
| Extend a novel into other media | Organize comic storyboards, character visual assets, and short-drama material from existing chapters, characters, and scenes | [Comics](./docs/public/modules/comic-workspace.md) · [Short drama](./docs/public/modules/short-drama-workspace.md) |

The **Creative Hub** also provides conversational creative guidance, planning, and tool calls to help you find your next step. Comics and short drama work best once the novel's main line, characters, and chapters are clear. [About the Creative Hub](./docs/public/modules/creative-hub.md)

## How Director V2 works

**V2 does not mean fully automatic.** You set the direction first, then authorize a range; the Director only advances within that range, stops when it is done, and waits for you to choose the next stretch instead of writing on by itself.

| Mode | How the AI proceeds | What you do |
| --- | --- | --- |
| **Fully automatic** | Within the range you authorize, it fills in the needed planning, writes prose, reviews, and saves; ordinary stage results continue automatically | Choose the direction and range first; handle explicit pauses when they occur, then continue from the book's Director console |
| **Stage-by-stage confirmation (semi-automatic)** | Saves results at stages that need confirmation and waits for your review before continuing; prose is confirmed at batch wrap-up | Open the current stage's result, review it, and click confirm; no need to trigger the whole chain chapter by chapter |

The current mode is shown next to the book title and at the top of the Director console, and later prose batches keep using the selected mode. Stage confirmation happens in the book's Director console; "Run records" is for viewing status and opening the source page, while continue, resume, and cancel actions are handled in the source workspace.

The system may pause when a model is unavailable, replanning is needed, usage protection kicks in, or there is a data-integrity issue. Ordinary local quality issues are recorded as chapter reminders by default and writing continues; if you explicitly choose the "quality first" handling strategy, it may wait for manual handling after prose is saved.

The V2 per-chapter default cap is **100,000 tokens**, covering that chapter's generation, review, revision, and material-organization calls combined. New chapters count input after deducting provider-reported cache hits, plus output; historical chapters keep their original metering. This is a usage-protection cap, different from a whole-run budget. When the cap is reached, you can see why in the book's Director console and continue the chapter with the suggested or a custom allowance, keeping the prose, accumulated usage, and recovery position.

### Legacy Director mode (V1) compatibility

New books use Director V2 by default. V1 is the legacy staged workspace, kept for continuing existing novels or for users who prefer the original workflow: it uses its own tasks, checkpoints, and recovery flow, and historical novels keep their version. For an existing novel, finish the current run first, then switch versions in the book's settings; saved prose and history are kept, and switching only saves the choice — it does not start generation automatically, and it does not resume the other version's old tasks. Desktop and source deployments offer the V1/V2 choice by default; to temporarily disable V2, explicitly set `DIRECTOR_NEXT_ENABLED=false`. This switch only controls whether V2 is available; it never changes an existing novel's Director for you. Short stories use a separate workflow and do not take part in Director version selection.

## FAQ

**Does it cost anything?** The software is free and open source. Writing consumes tokens from the model API you configure, billed by your provider; the usage page shows consumption per chapter and per step.

**How do models connect?** Add a provider, API key and model name in settings and pass the connection test. Planning, prose, review and book analysis can each use a different model, with fallbacks; local model services work too.

**Where is my manuscript stored?** On your machine, including prose, settings and story assets. Whole-book TXT, Markdown and JSON export are built in.

**How long a book can it handle?** Director V2 plans the whole book up front — the 200-chapter, ~600k-character plan above was laid out in one planning pass. How well it holds depends on the model you choose and your judgment at key stages; the studio keeps the plan, threads and state accounted for.

**Can it continue a manuscript I already have?** Yes. Existing novels can be imported and continued, and book-analysis results can seed a new book. Projects from the legacy director mode keep their original workflow.

**Can it write in English?** Yes. Both the interface and the writing language support English, selectable per book.

**Is the output ready to publish as-is?** It still needs the author's eye. Review, revision and anti-AI-pattern rules help, but no platform acceptance or traffic outcome is promised.

## What's new

<details>
<summary>Expand the v0.9.10 release notes</summary>

### 2026-12-25 · v0.9.10

This release resolves 32 issues across model routing and fallback consistency, legacy production resume compatibility, AI Live usage and reconnect handling, manual creation and Auto-Director opening handoff, and continuation planning section fidelity.

#### Fixes

- Model routes now apply protocol, reasoning effort, and output caps strictly to matching provider/model identities, including during chapter continuation. Structured fallback models persist independent protocol, format, and reasoning effort settings, support clearing output caps back to default, and preserve cancellation errors instead of wrapping them as primary failures. Route lookup database errors now surface clearly instead of silently falling back to defaults.
- Existing novels started before this upgrade resume production cleanly without false snapshot conflicts from new fallback fields, and compatible providers with provider-level reasoning effort no longer trigger configuration drift during structured review and repair.
- Custom provider authentication stays consistent across model discovery, connectivity checks, generation, and image generation. Knowledge-base embedding credentials and URLs save independently without overwriting writing providers, and quick setup avoids overwriting existing custom providers while syncing probed protocols immediately.
- Removing or disabling a provider checks all active references including structured fallback. Local provider updates and removals no longer block on model list refreshes, refresh errors surface separately, and manual capability overrides can be restored to auto-detected profiles.
- AI Live displays the actual resolved provider, model, rendered prompt, and thinking toggle, aggregates usage across structured generation and JSON repair, isolates empty-stream fallbacks and semantic retries into separate cards without double-counting, removes expired active sessions after reconnect, and avoids duplicate cache metrics.
- Manual creation and Director V2 original/continuation openings persist target platform selections (including AI recommendations and continuation retries), stop creating orphan books when opening is cancelled, and allow platform updates while manual creation confirmation is pending.
- Auto-Director confirmation retains adopted reference/continuation carryover contracts and book-level issue policies, and clearing a reference book in the form cleanly removes previous sources and carryover contracts instead of reviving them.
- Resource recommendations during manual creation follow the selected model. Continuation sources and author-selected analysis sections (including style and technique) flow strictly into Director V2 macro, world, character, and volume planning without silently falling back to raw text on database errors, while AI freedom and project mode enter planning context and source errors display actionable bilingual guidance.

#### Acknowledgments

- Sincere thanks to @juhuakaipingagier for your continued testing and feedback—submitting 32 more issue reports (#597–#604, #608–#617, #622–#626, #632–#637, #643–#645) that helped us pinpoint and fix the model routing, provider configuration, AI Live, and book-opening issues in this release.

[Full release history](docs/releases/release-notes.md) · [Character feature plan](docs/plans/character-system-upgrade-plan.md) · [Published desktop installers](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

Check GitHub Releases for **v0.9.10** availability on each platform. `v0.9.9`, `v0.9.8`, `v0.9.7`, `v0.9.6`, `v0.9.5`, `v0.9.4`, `v0.9.3`, `v0.9.2`, `v0.9.1`, `v0.9.0`, `v0.8.14`, `v0.8.13`, `v0.8.12`, `v0.8.11`, `v0.8.10`, `v0.8.9`, `v0.8.8`, `v0.8.7`, and `v0.8.6` all provide complete five-platform installers, as does `v0.8.5`; `v0.8.4` lacks a Windows build, `v0.8.3` was tagged but its packaging failed so it has no installers, and the annotated `v0.8.2` tag does not correspond to a downloadable release either. See the [full release history](docs/releases/release-notes.md) for features and credits. Development features need to be verified in a source environment.

</details>

## Sponsors and support

Thanks to the following sponsors for supporting this project:

<p align="center">
  <a href="https://www.blacksmith.sh/"><img src="./assets/sponsors/blacksmith-powered.png" alt="CI powered by Blacksmith" height="72" /></a>
  <a href="https://dartnode.com"><img src="./assets/sponsors/dartnode-powered.png" alt="Powered by DartNode" height="72" /></a>
  <a href="https://www.vultr.com/"><img src="./assets/sponsors/vultr.svg" alt="Powered by Vultr" height="72" /></a>
</p>

<p align="center">This project is tested with <a href="https://www.browserstack.com/">BrowserStack</a>. Documentation powered by <a href="https://mintlify.com">Mintlify</a>. Hosting sponsored by <a href="https://www.simafri.com/en/managed-vps/">Simafri</a> (managed VPS).</p>

<!-- Verified on DartNode: DNOS-0F4D2E99 -->

## The creation chain, from idea to chapter

Below is the continuous long-form creation path. Solid lines are creative progress; dashed lines import material or provide constraints as needed. Short stories enter their own planning, generation, and whole-piece review flow.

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

- **External worlds and characters:** [world samples](./docs/public/modules/world-sample-library.md) import as per-book world copies and [character library](./docs/public/modules/character-library.md) assets import as per-book characters, adjusted to the current story; plot changes stay inside the book, and whether long-term assets sync back is your call.
- **Style and de-AI:** the [writing-style engine](./docs/public/modules/style-engine.md) and [anti-AI rules](./docs/public/modules/anti-ai-rules.md) provide the active expression constraints. Specialized checks join chapter review per your settings; when fixes are needed, they follow the local-revision flow and rule permissions, while reminder-only rules stay as quality reminders.
- **Reference material and state feedback:** book analysis and the knowledge base provide on-demand reference, and the character, resource, and foreshadowing state synced after each chapter feeds later chapters, helping continuous writing carry forward what has already happened.

Director V2 orchestrates this chain (legacy V1 uses its own orchestration), and saved novel material can be reused. Chapter review and revision follow the current quality strategy; for pausing and recovery, see the [guide](#when-it-pauses-or-errors).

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

You can also search modules and usage questions on the [online documentation site](https://biznovelstudio.com).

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
Copy-Item server/.env.example server/.env
```

```bash
# macOS / Linux
cp server/.env.example server/.env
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

- [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill): a portable Agent Skill for long-form fiction in English and Chinese (Codex, Claude Code, Gemini CLI and other Agent Skills clients). If you prefer working inside a coding tool, you can hand book creation, half-written manuscript takeover, book analysis, planning, prose, and revision to your assistant following the Skill workflow — tracing plot evidence against source lines and checking continuity while originals stay untouched — with artifacts saved as local Markdown / YAML files you can read, edit, and back up directly.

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

### Writing in your agent tool: Ani Book Skill

If you would rather advance a long-form novel inside the local file workspace of Codex, Claude Code or a similar tool — in English or Chinese, including taking over a half-written manuscript — check out the companion [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill), which plans, writes, and reviews through staged artifacts. This repository provides the visual studio; choose whichever entry point fits your habits.

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=ExplosiveCoderflome/AI-Novel-Writing-Assistant&type=Date)](https://star-history.com/#ExplosiveCoderflome/AI-Novel-Writing-Assistant&Date)

## License

This project is licensed by default under [GNU AGPL-3.0-only](./LICENSE), with additional terms (attribution, modified-version identification, trademarks) in [NOTICE](./NOTICE).

- Comply with AGPL-3.0 and you may use it for free, including commercially. If you offer a modified version as a network service, you must publish the modified source to its users and keep the attribution NOTICE requires.
- New contributions are submitted under [CLA.md](./CLA.md) by default and distributed with the project under AGPL-3.0-only.

[Contributing and licensing](./CONTRIBUTING.md)
