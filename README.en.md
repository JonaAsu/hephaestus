# Hephaestus

[Español](README.md) · **English**

A **local** board to create tasks, categorize them by domain and project, and dispatch them to AI coding agents —Claude Code, Codex, Qwen Code and any OpenAI-compatible provider through OpenCode—, alone or chained in a pipeline. Everything runs on your machine; nothing leaves it except what each agent would already send to its provider.

> **Status.** Claude Code and Codex (0.166, signed in with ChatGPT) are verified end to end with real runs. For OpenCode (2.2.5), permissions, provider and effort are verified; the rest of OpenCode and all of Qwen Code have only been tested with simulated binaries (see the [agent matrix](#agents)). Read [SECURITY.md](SECURITY.md) before using it: it runs agents on your repositories. The documentation under `docs/` is in Spanish.

![Board with tasks from three projects across its seven columns, from Backlog to Failed](docs/capturas/en/tablero.png)

<sub>The screenshots on this page use sample projects, tasks and usage.</sub>

## What it does

- **Kanban board** (Backlog → Ready → Queued → Running → Review → Done / Failed) or a list, with domain and project filters, drag and drop, multi-select and batch queueing. Tasks can be scheduled, linked so they run in order and [repeated every few days](#more-task-options).
- **Locked queue**: a project never runs two runs at once, FIFO order per project, configurable parallelism across projects and a daily time budget. It survives restarts.
- **Multi-agent pipelines**: up to 10 steps per task, each with its own agent, role, model and effort; each step receives the summary, the touched files and the diff of the previous one. With **verification steps** that run your tests and **reviewers with a verdict**: whatever fails goes back to the agent to be fixed.
- **Interactive permissions**: whatever no policy approves is asked to you while the agent waits; if you don't answer, it is denied automatically.
- **Change review** (optional, per task): if the task changed files, it ends in Review with each run's diff per file; you approve it or request changes, and the same agent makes them in its session.
- **Git without touching your folder** (optional): each task's work goes to a commit on its own branch, with only its files and no checkout; branch, message and author come from patterns and can be edited on each commit.
- **Isolated tasks and competition** (optional): a task runs in its own copy of the repository, or several agents solve the same one and you keep the best.
- **Sessions**: lists each agent's sessions, links them to projects, detects the ones open in a terminal and offers to run on a copy (*fork*).
- **Reports**: usage by domain, project and agent over a date range, and which agent gets it right the first time, exportable to CSV and JSON.
- **Agents**: the real status of each one, capabilities, plan usage (Claude and Codex), model discovery and hot editing.
- **Connections**: which databases each project can query over MCP and with what permissions; in production, no direct writes.
- **Projects with history**: the exact prompt and final answer of each run, with search, usage per day and linked sessions.
- **Templates and prompt improvement**: role templates or fixed ones, and an improver using a local model (LM Studio, Ollama) or one of your agents.
- **Session memory** (optional): a log and summary of each session in the database and in your notes, so context is not lost.
- **Project map** (optional): a scan of each repo (files, imports, routes, tables) that agents receive as a short index and read in full only when they need it. You choose it per task (checked by default according to the setting), it is generated on its own when a component is created, regenerated when the commit changes, can be viewed and downloaded from the project and, if you turn it on, a model describes in one line what each file does (only what is new or changed). See [docs/INTEGRACIONES.md](docs/INTEGRACIONES.md).
- **Integrations**: the board's MCP server, a mirror in Obsidian, Logseq or a Markdown folder, and signed webhook notifications ([docs/INTEGRACIONES.md](docs/INTEGRACIONES.md)).
- **Global search** (Ctrl/⌘ + K) across tasks, projects, components and runs.
- **Preferences**: theme (Forge, Light, Dark or the system's), density, side or top menu, text size, language (Spanish or English), time zone and date format. They are saved in the browser.
- **Mobile-first**: every screen works on a phone.

<img src="docs/capturas/en/celular.png" alt="The board on a phone" width="300">

## Principles

- **Local first.** The server listens on `127.0.0.1`. Access from another PC is optional and only through a WireGuard VPN with a token ([docs/ACCESO-REMOTO.md](docs/ACCESO-REMOTO.md)). There is no multi-user mode.
- **Configurable agents.** Each agent declares its capabilities; OpenAI-compatible providers are added by configuration, without code.
- **One write at a time.** Per-project and per-session locks keep two agents from stepping on the same repository.
- **No secrets or personal data in the repo.** Keys live in `.env`; the real `agents.json`, `seeds.json` and `opencode.json` are gitignored.
- **Honesty.** What an agent doesn't support is not offered, and what could not be verified is said so.

## Requirements

- Node.js ≥ 22 and pnpm ≥ 12.
- The CLIs of the agents you want to use, already authenticated. **The exact steps for each one are in [docs/AGENTES.md](docs/AGENTES.md)** and `pnpm diagnostico` tells you which ones are missing.
- **Claude Code** works through `@anthropic-ai/claude-agent-sdk`, a **proprietary Anthropic package** that is *not part of this project*: it is an **optional** dependency that you install yourself, under Anthropic's terms, and the adapter loads it only when used (without it the other agents work and the Agents screen tells you how to install it). In a development clone, `pnpm install` brings it as a development dependency (types and tests); if you install production only, add it with `pnpm add -w @anthropic-ai/claude-agent-sdk`. Whoever copies or redistributes the project is responsible for complying with those terms. You only need to have signed in once with Claude Code. Details in [docs/AGENTES.md](docs/AGENTES.md#claude-code-tipo-claude) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- The dashboard runs **on the host**, not in Docker: it needs `~/.claude`, `~/.codex`, the CLI binaries and the keychain. Tested on **macOS**; it should work on Linux; Windows is not supported.

## Install and use

```bash
pnpm install
pnpm configurar                             # creates .env, agents.json and seeds.json from the examples (never overwrites yours)
# edit seeds.json (your projects and real paths) —or do it later from the Projects screen— and keep only the agents you use in agents.json
pnpm diagnostico                            # what is missing for each agent, with the exact commands
pnpm build && pnpm start               # UI + API at http://127.0.0.1:8040
```

To develop: `pnpm dev:server` (API and worker on :8040) and `pnpm dev:web` (UI at http://localhost:5173 with a proxy; requires `ALLOWED_ORIGINS=http://localhost:5173`, which is already in `.env.example`).

Before dispatching tasks that edit files, open **Settings → Permission policies** and create a global policy with `Read`, `Edit` and `Write`. With no policies, each tool is asked to you (or denied, if you turn interactive permissions off).

## Agents

| | **Claude Code** | **Codex CLI** | **Qwen Code** | **OpenCode** (runner) |
| --- | --- | --- | --- | --- |
| How it runs | Agent SDK (`query`) | `codex exec --json` | `qwen -o stream-json` | `opencode run --standalone --format json` |
| Providers | Anthropic (your subscription) | OpenAI (your login) | Alibaba / compatible | DeepSeek, Ollama, LM Studio, DashScope and any OpenAI-compatible |
| Resume a session | Yes | Yes | Yes\* | Yes\* |
| Run on a copy (fork) | Yes | Yes | No | No |
| Effort per run | `low` … `max` | Configurable (`model_reasoning_effort`) | No | Configurable (`model#effort`) |
| Cost in USD and budget | Yes | Value calculated when the run ends, from OpenAI's price list; no budget | No (tokens) | No (tokens) |
| Interactive permissions | **Yes** | No: the modes (manual, plan, edit, automatic) map to the sandbox | No: the approval mode is derived from the policy | No: the modes are translated into explicit permission rules |
| List sessions | Yes | Yes (`~/.codex/sessions`) | Yes, per directory | Yes (`opencode session list`) |
| Detects a session open in a terminal | Yes | No | No | No |
| **Verification** | **Real E2E** (`pnpm e2e:claude`, `e2e:pipeline`, `e2e:permisos`) | **Real E2E** (`pnpm e2e:codex`) | Simulated binary | Permissions, provider and effort against the real CLI (2.2.5, `pnpm e2e:confinamiento opencode`); the rest, simulated binary |

\* Not verified against the real CLI: `pnpm e2e:qwen` and `pnpm e2e:opencode` do it (they skip with a notice if the CLI is not installed). If you try them and something differs, an issue with the real output is very valuable.

What an agent doesn't support is not offered in the UI and the server rejects it with a message. How to configure each one, with the exact commands and what is verified: **[docs/AGENTES.md](docs/AGENTES.md)**. The **Agents** screen shows each one's real status, whether its key variable is missing, and compares the declared models with the ones the provider says it has.

### Following a run

**Runs** shows the queue, why each task is waiting and the agent's live console: what it says, the tools it uses and their results. You can cancel at any time.

![Live console of a run, with the queue and recent tasks beside it](docs/capturas/en/consola.png)

### Permissions: what happens with what no policy approves

**Policies** (Settings) define which tools an agent can use without asking. For everything else, with Claude, a dialog appears to **allow or deny** while the agent waits. If you don't answer in time (60 s by default) it is denied automatically and the agent keeps working; that task ends in **Review**, not Done, so you can look at what was left undone. If you prefer that anything not approved is denied without asking (unattended queues), turn off *Ask before using unapproved tools* in Settings. Cancelling a run with a pending permission expires it without hanging the agent.

### Pipelines: several agents in one task

In **New task** you can add steps (up to 10). Each has its own agent, role, model and effort, and receives what the previous one did: the summary, the modified files and the diff (the first 400 lines by default —setting *Diff passed to the next step*—; the full diff stays in a file and its path is given to the agent). The diff is measured against a snapshot of the working tree taken right before each run, without touching your index or creating commits. If a step fails or is cancelled, the task goes to Review/Failed and **retry** continues from that step, without repeating the previous ones. Each role's prompts are templates editable in Settings.

![New task dialog with a verification step and a review step whose verdict decides](docs/capturas/en/pipeline.png)

**Saved pipelines and proposal.** Above the steps, “Save this pipeline…” stores the combination under a name so you can apply it to another task. “Propose pipeline” asks a model (the *Prompt improvement* engine) to read the task and suggest the steps. The proposal only fills in the form, with its reason, and is limited to what exists: a model or permission the agent doesn't have is replaced with one of its own and you are told; an invented agent invalidates it.

**Verification.** A verification step uses no model: it runs the *verification command* of each component of the task (the one you set in Projects → Components: `pnpm test`, a lint, a build) in its folder. If it fails, the output goes back to the agent of the previous step, which fixes it in the same session, and it is verified again; up to 2 times by default. If it still fails, times out or there is no agent before it, the task ends in **Review**. The command runs with a minimal environment (without the server's keys) and is defined by a person, never by an agent.

**Review with a verdict.** A step can be marked “Its verdict decides” (those using the *revisar* template start that way). Its agent ends with `aprobado` (approved) or `cambios` (changes); with changes, the list of fixes goes back to the agent of the previous step and the reviewer looks again. Up to 2 times by default; then the task ends in **Review** for you to decide. If the reviewer writes no verdict, the step counts as a regular one and the pipeline continues.

### Reviewing what the agent did

With “Review the changes before marking it done”, a task that modified files ends in **Review** with the diff of each run. You approve it, or write what to change and the same agent does it in its session. From there you can also leave the work in a commit, on the task's own branch.

![Reviewing a task: description, acceptance criteria and diff per file](docs/capturas/en/revision.png)

### More task options

**Isolated tasks.** Under “More options”: the task runs in its own `git worktree`, in a new session, without touching the project folder, and can run alongside other tasks of the same project. When it ends, you **apply** the changes to the project (if they clash with something that changed there, it is rejected without touching anything) or **discard** the copy. The components must be in a git repository; the copy starts from the last commit, so it doesn't see uncommitted changes. What git ignores (installed dependencies, `.env`) is linked according to a setting.

**Competition between agents.** The same task, not yet run, with up to 3 more agents, each in its own copy and in parallel. You compare, apply the best one and discard the rest.

**Attachments.** Screenshots, a PDF or a log, from the task detail. The agent receives each file's path and opens it if useful.

**Acceptance criteria.** One per line. They travel in the prompt of every agent step: the implementer knows when it is done, and a reviewer uses them as a checklist.

**Recurring tasks.** Every N days: when a task ends, the next one is scheduled with the same configuration and queues itself when its time comes.

**Undoing the changes.** Returns a finished task's files to how they were before. If any of them changed afterwards, it touches nothing and tells you. It does not undo commits.

**Project lessons.** When requesting changes in a review you can mark the correction to be remembered: agents receive it in that project's next tasks. You can also add and delete lessons by hand in the project (up to 40).

**Fallback agent.** If a step fails (limit reached, CLI down), it is retried once with another agent, in a new session and with its default model. It is chosen in Agents.

**Budget per project.** A monthly cap in dollars (API + subscription equivalent). Once reached, that project's tasks wait in the queue until next month or until you raise it.

### Projects

Each project gathers its usage, its tasks with the exact prompt and answer of every run, its sessions and policies, and its components (the folders the agents work in, with their files and git status, read-only).

![Project summary: tasks by status, last run and usage](docs/capturas/en/proyectos.png)

### Adding an OpenAI-compatible provider without touching code

Mistral, LM Studio, a home-made vLLM, DashScope… it is enough to **declare an agent** in `agents.json`:

```json
{
  "id": "mistral",
  "tipo": "opencode",
  "nombre": "Mistral",
  "runner": { "provider": "mistral", "baseURL": "https://api.mistral.ai/v1" },
  "modelos": ["codestral-latest"],
  "esfuerzos": [],
  "auth": { "modo": "api-key", "envKey": "MISTRAL_API_KEY" }
}
```

The dashboard builds OpenCode's provider block from that (and from your optional `opencode.json`, if you want context limits or other options; see `opencode.example.json`). Each run gets **only its own** key variable; in the configurations the key is written as a `{env:NAME}` reference, never as a value (a literal value is rejected at startup). Providers that OpenCode ships with (such as `deepseek`) don't need a `baseURL`. Restart the server so it picks up the new agent; names, suggested models and the default role can be edited live from the Agents screen.

## Reports and export

![Reports: usage by domain, project and agent](docs/capturas/en/informes.png)

The **Reports** screen shows usage by domain → project → agent (runs, tokens, cache, time, cost and denied permissions) for today, 7 days, 30 days or the whole history. **Tokens** (new input → output, without what was read from cache) are the measure for comparing agents. The USD value is split by how each run is paid: **API cost** is what was paid per use with a key, and **Subscription equiv.** is what the work done on a Claude or ChatGPT subscription would have cost through the API (it is not charged separately; the board and console show it with “≈”). Codex reports tokens, not dollars: its value is calculated with LiteLLM's public price list, downloaded once a day (it can be turned off). A “—” means *unknown*, never *it cost zero*.

**Effectiveness.** By agent + model and by template: what share of the steps is solved the first time (no failure, correction or retry), with average duration and cost.

**Export CSV / JSON** downloads the runs in the range with the domain, project, task and role names. In the CSV, cells that would start with `=`, `+`, `-` or `@` are neutralized so a spreadsheet doesn't run them as formulas.

## Packaged version (no terminal)

`pnpm release` generates `dist-release/hephaestus-<version>/` and its `.tar.gz`: the packaged server, the UI, the migrations and launchers for macOS. It opens with a **double click on `iniciar.command`**, which starts the board and opens it in the browser (if it was already running, it just opens it). It is stopped with `detener.command`, and `instalar-inicio-automatico.command` makes it start on login (a LaunchAgent of your user, no admin). Requires Node 22. The first time it installs `better-sqlite3`, which is native, and the Claude Code SDK, which is proprietary and not redistributed. It uses `npm ci` with the exact versions that passed the tests, so Internet access is needed. Your data lives in `~/.ai-services-dashboard` (or in `AISD_HOME`): updating means unpacking the new version. Details in the package's `LEEME.md`.

## Data, backups and updating

Everything lives in `data/` (next to the database; change `DATABASE_URL` to move it):

| What | Where |
| --- | --- |
| Tasks, runs, events, permissions, settings | `data/dashboard.db` (SQLite, WAL mode) |
| Diff and change summary of each run | `data/runs/<id>/` (deleted when retention expires) |
| Full map of each component (the one the agent reads) | `data/mapas/<component>.md` (regenerated on its own; the index and descriptions are in the database) |
| Working copies of isolated tasks | `data/copias/<task>/` (deleted when applied or discarded) |
| Files attached to tasks | `data/adjuntos/<task>/` |
| Backups | `data/backups/` |
| Your agents and projects | `agents.json`, `seeds.json`, `opencode.json` (at the repo root; gitignored) |

```bash
pnpm backup                    # consistent copy in data/backups/ (the last 10 are kept)
pnpm backup ~/Backups --keep 30
```

The copy uses SQLite's online backup API: it is **consistent even while the server is running** (copying the file by hand during a write can leave it broken). **Restore**: stop the server, replace `data/dashboard.db` with the copy and delete `dashboard.db-wal` and `dashboard.db-shm` if they exist.

**Update**: `git pull && pnpm install && pnpm build && pnpm start`. On startup the pending migrations are applied and, if the database already had data, an automatic copy is made first in `dashboard.db.bak`; a jump of several versions applies them all in order with a single backup. **Retention**: for finished runs older than the *Run retention* setting (30 days by default), the console events and the diff are deleted. The run stays in the project history with its prompt, final answer and usage, and tasks are untouched.

## How the queue works

- You queue tasks from the board (or in batch). The worker reads the queue **from the database**; if the server restarts, what was queued resumes by itself in the same order.
- **A project never runs two runs at once**, and within a project the order is strictly FIFO (a running pipeline keeps its place between steps). Different projects run in parallel up to the configured maximum.
- A **session open in a terminal or in the editor** doesn't receive tasks (it would interleave turns in its history); the Queue panel tells you and offers to **run on a copy**.
- The **daily budget** of execution time pauses the queue when exhausted (it is what actually consumes your subscription's usage window).
- If the server dies mid-run, that run is left `interrupted`, its task in Review and its pending permissions expired: it is never re-dispatched on its own.

## Security

A summary; the detail, the threat model and the **known limits** are in [SECURITY.md](SECURITY.md). The most important:

- The server listens only on `127.0.0.1` (or, if you ask, also on your VPN with a token: [docs/ACCESO-REMOTO.md](docs/ACCESO-REMOTO.md)) **and** validates `Host` and `Origin` (HTTP and WebSocket) against CSRF and DNS rebinding; no response can be framed in another page (clickjacking) and the UI has a strict CSP.
- Each agent runs with an environment built **from scratch**: an `ANTHROPIC_API_KEY` from your shell never reaches Claude Code.
- What agents write is shown as plain text and goes through a secret redactor; files that look like secrets don't enter the diffs.
- The server never executes anything from a repository's content when measuring changes (no hooks, no git filters, no `fsmonitor`).
- **A limit worth remembering:** the permission policy is not a sandbox against an agent you gave `Bash`; that agent can talk to the local API. For real isolation use a container or a separate user.

## Development

```bash
pnpm verify              # typecheck + lint + tests + privacy + versioning + licenses (the gate for every change)
pnpm diagnostico              # diagnosis of your installation and of each agent
pnpm seguridad           # pnpm audit + gitleaks (history and tree) + semgrep, in ephemeral containers (needs Docker)
pnpm acceso              # token to enter from another machine (--rotar generates another)
pnpm webhook             # secret used to sign notifications (--rotar generates another); see docs/INTEGRACIONES.md
pnpm release             # packaged version with double-click launchers (dist-release/)
pnpm version:minor       # bumps the version (minor = feature, patch = bug, major = breaking) and closes [Unreleased]
pnpm e2e:claude          # REAL tests against Claude Code (cost cents; they use a temporary directory)
pnpm e2e:pipeline        #   2-step pipeline with a large truncated diff
pnpm e2e:permisos        #   allow, deny, expire and cancel with a pending permission
pnpm e2e:mapa            #   project map: scan, descriptions and the agent reading it
pnpm e2e:codex | e2e:qwen | e2e:opencode   # against those CLIs if you have them (E2E_MODEL=<model>)
pnpm e2e:codex-pipeline  # mixed Claude → Codex → Codex pipeline
pnpm e2e:confinamiento   # that each permission mode does what it says (claude | codex | opencode | qwen)
```

The E2E tests dispatch real tasks with the cheapest model inside a disposable temporary directory (they don't touch your repos or your sessions) and delete what they create. See [CONTRIBUTING.md](CONTRIBUTING.md) for the project rules and how to add an agent.

**Before publishing a fork**: `pnpm verify` includes `scripts/check-privacy.mjs` (home paths, private IPs, emails, keys and the names of your projects from `seeds.json`) and `scripts/check-licenses.mjs`. Git history can keep data you already removed from the tree: `scripts/export-public.sh <folder>` generates a new repository with a single commit of the current tree, verified.

## Structure

```
apps/server        API + worker + persistence (Fastify, Drizzle, SQLite)
apps/web           UI (React 19, Vite, Tailwind)
packages/core      pure domain: entities, state machines, ports, queue planner
packages/adapters  one module per agent + the CLI process base
scripts/           verification (privacy, licenses, gate) and public export
```

## Databases

By default everything lives in **SQLite** (`data/dashboard.db`): zero configuration. To use **PostgreSQL**
(e.g. your own server over WireGuard), **Settings → Database** manages it fully: connection
(the password is encrypted with AES-256-GCM using the local key `data/.dbkey`, never stored or sent in
the clear), connection test, migrations on the created database (you run `CREATE DATABASE` yourself), data transfer
**in both directions** (table by table, with count verification) and engine choice (applied on
restart). The data layer is double (a SQLite/PG mirror validated by the same contract
suite); to run those tests against a real Postgres:

```bash
docker run -d --name aisd-pg-test -e POSTGRES_PASSWORD=test -p 5433:5432 postgres:16-alpine
PG_TEST_URL=postgres://postgres:test@127.0.0.1:5433 pnpm test
```

## License

[GNU AGPL v3](LICENSE) © Jonathan Valenzuela: you may use, study, modify and redistribute it. If you distribute a modified version, or offer it to other people as a network service, you must give them the complete source code of your version under this same license. Modifying it for your own use does not require publishing anything. The license covers **only this repository's code**: it depends on `@anthropic-ai/claude-agent-sdk`, which is proprietary Anthropic software (not redistributed here; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
