<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio icon" width="88" height="88" />
</p>

<h1 align="center">AI Novel Writing Studio</h1>
<p align="center"><strong>Biz Novel Studio · From a single idea to a complete long-form novel</strong></p>
<p align="center">AI Director V2 runs planning and writing end to end, while the author stays in control: you set the direction, you authorize the range, changes are previewed first, and your own writing is never silently overwritten.</p>
<p align="center"><sub>Open-source AI novel writing assistant and long-form production studio.</sub></p>

<p align="center"><a href="README.md">简体中文</a> | English</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><strong>⬇ Download the desktop app</strong></a> ·
  <a href="https://demo.biznovelstudio.com"><strong>▶ Live demo</strong></a> ·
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
  <img src="https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?style=flat-square" alt="Frontend · React + Vite" />
  <img src="https://img.shields.io/badge/AI-LangChain-0EA5E9?style=flat-square" alt="AI · LangChain" />
  <img src="https://img.shields.io/badge/Agent-LangGraph-7C3AED?style=flat-square" alt="Agent · LangGraph" />
  <img src="https://img.shields.io/badge/RAG-Qdrant-E63946?style=flat-square" alt="Vector search · Qdrant" />
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>

---

All you need to start is an idea. Director V2 connects your story direction, characters, world, and chapters, and keeps planning, writing chapter by chapter, reviewing, and saving within the range you authorize; short stories follow their own complete, self-contained workflow. It is built for people writing their first novel, and it also gives authors and developers who maintain long-running story material — or who research AI writing pipelines — finer-grained tools.

**The desktop app is the fastest way to start writing; the source version is for development and self-hosting.** Models run on your own API configuration, and knowledge-base retrieval can be enabled as needed.

![Home: continue your current novel, check manuscript progress, and open the director workspace](./mintlify-docs/images/en/01-home.png)

[What's new](#whats-new) · [What it can do](#what-it-can-do-today) · [The author stays in control](#the-author-stays-in-control) · [How Director V2 works](#how-director-v2-works) · [Quick start](#quick-start) · [Feature preview](#feature-preview) · [Documentation](#documentation) · [Contributing](#contributing)

## What's new

### 2026-12-30 · v0.9.13

This major feature and workflow release introduces an end-to-end independent cold-reading and manuscript revision loop, a unified prose workspace with a context-aware AI Writing Assistant, cross-chapter focused review and Project Time Machine, multimodal assistant sessions, per-model context and output limit controls, model routing presets, and opt-in diagnostics, alongside broad stability, book analysis, knowledge-base, and security fixes.

#### New

- **Cold reading, book-wide revision, and unified prose workspace**: Added independent AI reader cold-reading with engagement/fatigue curves, verified inline quotes, gap guards, and before/after re-read comparisons; persistent second-draft revision sessions with per-item selection, categorized undo, and AI safe chapter rewrite; author preference learning with scoped exceptions; unified in-place read/edit/revise prose canvas with immersive fullscreen and a context-aware AI Writing Assistant; and a reorganized 5-group novel directory.
- **Focused review, book health check, Project Time Machine, and delivery verification**: Added natural-language cross-chapter focused review, resumable full-book health checks, and same-range reference book study; upgraded creation history into 5-layer version management with a 16-item restore checklist and copy/in-place safe rollback; and added pre-delivery verification summaries bound to manuscript versions.
- **Multimodal assistant sessions**: Unified multi-session management, protected deletion, context scoping, automatic conversation compression, and document/image uploads with vision-capability alerts across the Book Opening, Book Edit, and Outline assistants.
- **Per-model context/output limits, routing presets, and fallback chains**: Added independent per-model context window and max output configuration, relaxing legacy 16K/32K output token caps across key endpoints (supporting up to 1M context / 128K output without inflating routine chapter token budgets), along with named routing preset libraries, one-click provider switching, unified single-model vs. advanced 11-task view toggle, task fallback chains with health cooldown, and default-route compatibility preflight.
- **Story branching preview, writing quality refinements, and diagnostics**: Added read-only multi-branch story exploration, opt-in adaptive director / autonomous character draft experimental toggles, opt-in anonymized error reporting (off by default), sanitized local diagnostic exports, and in-app bug feedback.

#### Improvements

- **Desktop workspace UX and visual refresh**: Added resizable drag-to-width split panes with persisted widths across desktop workspaces, unified global Select controls, a borderless live AI execution status bar in the top bar, full-width dual-pane Title Studio and AI Book Opening workspaces, 4 new light/dark theme palettes with live preview, streamlined beginner workspace actions, and explicit scope labels for approval preferences.
- **Execution resilience, security, and import upgrades**: Excluded queue waits from model timeout budgets, added automatic `/v1` resolution and API key protection on custom provider URL changes, supported reverse-proxy Basic Auth + Cookie passthrough, moved AI Live observation into the LLM factory with cache/reasoning bounds, added Markdown (`.md`/`.markdown`) chapter import with a unified 12,000 non-whitespace character chapter cap, nested writing-formula rendering, and prompt post-validation with conversation history budgets.

#### Fixes

- Fixed preflight vs. runtime model configuration mismatches, false cross-model context budget rejections when pairing a large primary model with a smaller fallback model, and conflicts between custom calm chapter-ending preferences and default cliffhanger checks.
- Fixed `404 Collection doesn't exist` errors after switching same-dimension Embedding models or changing Qdrant URLs by keying collection verification on full endpoint, collection name, and dimension with automatic recovery.
- Fixed unset or blank book-analysis and timeout environment variables being parsed as `0` and clamped to minimums (such as 5000ms), raised default book-analysis stream idle timeout to 180s, added automatic split/compact retry for truncated analysis notes and style extraction, and added mode-aware validation with abort handling for creative carryover plans.
- Fixed cross-chapter focused review context isolation and exposed enum labels, second-draft concurrent lock protection, rapid checkbox save conflicts, categorized undo staleness invalidation, stream abort misclassification, transport error categorization, candidate-stage model-switch races, query/one-shot param preservation on redirects, dialog search dropdown focus, and idle director summary polling.
- Fixed Anthropic-compatible provider endpoints (such as `https://api.deepseek.com/anthropic`) passing connection tests while still failing with 404 in AI Book Opening or producing empty short-story outputs, adding explicit Anthropic protocol selection, one-time migration for existing configurations, protocol-mismatch hints, isolated structured-output strategies, and legacy capability profile compatibility (#718).

#### Acknowledgments

- Thanks to @Evanchy88 for merged PRs #684 (default fallback for blank book-analysis timeout/concurrency settings), #687 (in-dialog searchable dropdown positioning and focus), #688 (safe cleanup of temporary SQLite test directories), and #689 (stopping director summary polling when no records exist), as well as 12 additional fixes absorbed into beta (#685 via #712, #686 via #714, #724 via #735, #731 via #734, and #725–#730, #732, #733 via #737) covering queue timeout exclusion, custom provider `/v1` resolution, 180s stream idle timeout and truncated note/style recovery, redirect query preservation, structured transport error classification, base-URL API key protection, reverse-proxy auth passthrough, and Markdown chapter import with extensive regression tests.
- Thanks to @juhuakaipingagier for detailed feedback and structured proposals adopted in this release covering task fallback chains and structured recovery (#549, #618), book-analysis and outline post-validation and history budgets (#564, #566, #578, #590, #591), factory-level AI Live observation and cache governance (#627–#629), and creation rationale passthrough, blank-synopsis draft handoff, and approval preference scope clarity (#638, #641, #646).
- Thanks to @adminckfjadkfja for suggesting enhanced assistant capabilities (#508), driving unified multi-session management, context compression, and document/image multimodal support across all three assistants.
- Thanks to @Aotola for proposing safe whole-chapter rewriting in the Director workspace (#647), leading to diff-previewed, impact-checked, and undoable AI chapter rewriting.
- Thanks to @supermiee for the thorough root-cause report on blank environment variables being parsed as `0` and clamped to 5000ms timeouts in book analysis (#721), helping verify and complete default timeout/concurrency fallbacks across settings.
- Thanks to @xellossrobin for reporting and sharing reproduction details for Anthropic-compatible endpoints returning 404 in AI Book Opening and empty short-story outputs (#718), helping drive protocol selection, automatic migration, and structured-output isolation fixes.

[Full release history](docs/releases/release-notes.md) · [Character feature plan](docs/plans/character-system-upgrade-plan.md) · [Published desktop installers](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

Check GitHub Releases for **v0.9.13** availability on each platform. `v0.9.12` was tagged but its release check stopped before publishing so it has no installers; `v0.9.11`, `v0.9.10`, `v0.9.9`, `v0.9.8`, `v0.9.7`, `v0.9.6`, `v0.9.5`, `v0.9.4`, `v0.9.3`, `v0.9.2`, `v0.9.1`, `v0.9.0`, `v0.8.14`, `v0.8.13`, `v0.8.12`, `v0.8.11`, `v0.8.10`, `v0.8.9`, `v0.8.8`, `v0.8.7`, and `v0.8.6` all provide complete five-platform installers, as does `v0.8.5`; `v0.8.4` lacks a Windows build, `v0.8.3` was tagged but its packaging failed so it has no installers, and the annotated `v0.8.2` tag does not correspond to a downloadable release either. See the [full release history](docs/releases/release-notes.md) for features and credits. Development features need to be verified in a source environment.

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


## What it can do today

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

## The author stays in control

> The capabilities below have landed on the beta branch and will ship with the next stable release.

However fast the AI writes, it does not get to decide for you. This release turns "author edits are never silently overwritten, and dangerous operations explain themselves first" into hard rules:

- **Your own writing is guarded**: generation, syncing, and restores cannot quietly overwrite text you wrote or locked; a chapter title you change in the chapter outline is not rolled back by the old title after saving.
- **Deletions and clears are previewed first**: before syncing, affected chapters are listed explicitly, with chapters containing existing prose flagged; without ticking the confirmation, it cannot run. Editing planning fields alone never triggers a false "clear prose" warning.
- **Concurrent edits never lose drafts**: if you just wrote prose in another tab, executing from a stale preview is blocked with a prompt to re-preview, and your latest draft stays intact.
- **Manual locks + snapshot restore**: locked chapters are skipped automatically when restoring an old snapshot; you see an impact preview before restoring, and a backup snapshot is created automatically so you can always go back.
- **AI book edits show their impact first**: ask the AI in one sentence to change settings, characters, or upcoming chapter plans, and you first get a cross-stage impact preview; if you uncheck a prerequisite change but keep a later change that depends on it, the dependency gap is called out and requires your explicit confirmation. You choose what gets adopted.
- **Chat with characters, trace it later**: character conversations reply instantly without being blocked by background assessment; suggestions can be adopted or ignored, and whether later chapters reflect them — and where the quoted lines are — is visible at a glance. If a revision deletes the line, the stale quote no longer falsely shows as "reflected".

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

## Quick start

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
