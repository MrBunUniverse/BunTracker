# SlimeVR Server (SJ fork)

Kotlin tracking server, Tauri/React GUI (Bun Tracker), Quest integration, and the SolarXR protocol.

## Orchestration

Role, model chain, effort, and the active mode live in `~/.claude/CLAUDE.md`; this project does not override them. Project examples and brief rules, where present: `.claude/rules/model-routing.md` (untracked, optional).

- **Modes:** NORMAL is currently active; the global `Active mode` switch controls which mode is selected. MEDIUM is this project's label for the global NORMAL column. It is a mapping only, not a second switch. Use the column that matches the active mode.
- **Project orchestration (user-requested):** when the user asks for orchestration on a task, the main thread plans, delegates implementation and verification (T3 `delegate_task` when applicable), reviews each delegate's diff and evidence, and reports. Delegates implement and verify. The main thread is limited to planning, read-only checks, review, and reporting.
- **Inherited orchestration (provider switch):** when the user switches an Opus-orchestrated thread to GPT-6.2 Sol or Gemini 4 Neon, the new orchestrator follows the same global rules and continues from the earlier thread state.
- **Standalone Codex or delegated child:** a thread or child with no orchestration assignment does its own assigned work and starts no subagents unless its task says so.

## Priorities

1. Follow the current request and preserve its scope.
2. Preserve existing work. The worktree is often intentionally dirty (`firmware_backups/`, `.context-shears/`); never reset, stash, clean, or rewrite unrelated changes.
3. Fix the root cause with the smallest maintainable change.
4. Verify in proportion to the files changed and report results as actually run. Never assume or hard-code a test count.

## Current UI: edit only this copy

- The live UI is Bun Tracker (the Tauri app). Frontend: `gui/app/src/` (styles in `src/index.scss`). Tauri shell: `gui/tauri/`. It runs from the main checkout on `main`; `Start Bun Tracker.command` starts it with Vite on port 5173 and hot reload.
- Edit only that copy. Do not edit the retired Electron GUI (recoverable from git history), the old `tauri-spike/` layout (recoverable from the `checkpoint/pre-restructure` tag), any archived copy, or a copy in another worktree.
- From a session worktree, edits reach the running app only after they are committed on the session branch and fast-forwarded into `main` (`git -C <main checkout> merge --ff-only <branch>`). Check `git status` in a worktree before removing it.

## Repository map

| Area | Location | Notes |
| --- | --- | --- |
| Tauri shell | `gui/tauri/` | Native window, tray, capabilities; the crate root and `tauri.conf.json` live here |
| React interface | `gui/app/src/` | Components, hooks, state, styling |
| Native API contract | `gui/shared/electron-api.ts` | Types for `window.electronAPI`; import as `@shared/electron-api` |
| GUI tests | `gui/app/tests/` | Node-based automated suites |
| Tracking server | `server/core/` | Kotlin tracking, OSC, RPC, configuration |
| Desktop server | `server/desktop/` | Desktop entry point and packaged JAR |
| Protocol | `solarxr-protocol/` | Git submodule; FlatBuffers and generated libraries (re-fetch flatbuffers only for protocol regeneration: `git -C solarxr-protocol submodule update --init lib/flatbuffers`) |
| OpenVR bindings | `bindings-provider/` | `openvr` submodule is not checked out by default; fetch with `git submodule update --init --checkout bindings-provider/openvr` (`--checkout` is required due to `update = none`) |
| Launcher | `Start Bun Tracker.command` (repo root) | Starts the server, dongle bridge, and Bun Tracker |
| GUI tools | `tools/gui/` | Theme token check, resource measurement, icon source |
| Fork notes | `docs/fork/` | `CUSTOM.md` feature inventory, `UPSTREAM.md` merge and rollback workflow, `RELEASING.md` release process |
| Documentation | `docs/` | Start at `docs/README.md` |

Generated or local-state dirs are not source: `.backup/`, `.gradle/`, `.kotlin/`, `.pnpm-store/`, `.tools/`, `build/`, `graphify-out/`, `gui/app/dist/`, `gui/tauri/target/`, `gui/tauri/gen/`, `node_modules/`. Skip them. This is a convention; nothing tracked in this repo enforces it. Search with `rg` on explicit source paths (`gui/app/src`, `server/core`, `server/desktop`).

## Commands

Run from the repo root unless noted.

| Task | Command |
| --- | --- |
| All current checks | `pnpm verify` (add `--full` for server tests, jar, and the Tauri app) |
| Install dependencies | `pnpm install --frozen-lockfile` (one workspace and lockfile at the repo root) |
| GUI lint | `cd gui/app && pnpm run lint` |
| GUI tests | `cd gui/app && pnpm test` |
| GUI build | `cd gui/app && pnpm run build` |
| GUI dev and launch | `bash "Start Bun Tracker.command"` (server, dongle bridge, and Bun Tracker; Vite on 5173) |
| Server tests + jar | `./gradlew :server:core:test :server:desktop:shadowJar` |
| Protocol build | `cd solarxr-protocol && pnpm run build` |
| Theme token check | `python3 tools/gui/check-theme-tokens.py bun` |
| Doc link check | `pnpm check:docs` |
| Clean build caches | `pnpm clean` (keeps `server/desktop/build/libs/slimevr.jar`; first build afterwards is slow) |

## Verification

Run the checks for every area touched. If a command cannot run, report the exact reason.

| Changed area | Required verification |
| --- | --- |
| Documentation or agent instructions only | `git diff --check` and `pnpm check:docs`; confirm referenced commands exist |
| `gui/app/src/`, GUI config | `cd gui/app && pnpm run lint && pnpm test`; theme changes also run the theme token check |
| GUI build or packaging | GUI checks, then `cd gui/app && pnpm run build` |
| `gui/tauri/` | GUI checks, then `cd gui/tauri && cargo check && cargo test`; packaging changes also run `pnpm build` from the repo root |
| Kotlin/Java under `server/` | Relevant Gradle tests, then `./gradlew :server:desktop:shadowJar` |
| `solarxr-protocol/` | `cd solarxr-protocol && pnpm run build`, remove only `gui/app/node_modules/.vite`, then GUI checks |
| Shell launcher | `bash -n "Start Bun Tracker.command"` and `bash tools/launcher-tests/test-start-bun-tracker.sh`, plus a project-scoped process/port check if lifecycle behavior changed |

## Branches, commits and PRs

- **Remotes:** PRs go to `custom-private` (`MrBunUniverse/BunTracker-Dev`), base `main`. Always pass `--repo MrBunUniverse/BunTracker-Dev` to `gh` (bare `gh` targets upstream SlimeVR). Never push to `upstream`; push to `origin` or `public` only when the owner asks.
- **Branch first:** never commit to `main` for PR work. Branch first (`feat/`, `fix/`, `docs/`, `chore/` prefixes). The live app runs from `main`, so after a PR is merged, fast-forward local `main` (`git merge --ff-only`).
- **Pre-PR checks:** run the Verification table checks for every touched area, review staged files for secrets (see Safety), and keep one topic per PR.
- **PR body:** include Summary, Changes, Verification (commands actually run + results), and Limitations/follow-ups.
- **No AI attribution:** no Claude co-author, "Generated with", or other AI attribution lines in commits or PRs.
- **Permissions:** agents may branch, commit, push, and open a PR without asking once work is done and reviewed. Merging needs the owner's explicit OK every time. Never force-push, rewrite published history, or delete remote branches without asking.

## Skills and rules

Shared instructions live in `.agents/`. Read them directly; do not assume a tool has loaded them.

- `.agents/skills/slimevr-dev/SKILL.md`: for implementation, diagnosis, build, launch, protocol, or server work. Read only the reference it links for the task.
- `.agents/skills/apple-design/SKILL.md`: only for UI/UX review or design work.
- `.agents/rules/implementation-discipline.md`: before editing. `.agents/rules/ui-map.md`: before working under `gui/app/src/`. `.agents/rules/graphify.md`: before using Graphify.

`.claude/` is untracked and personal. A checkout may hold settings, rules, or skill copies there, which Claude Code loads on its own, but a fresh clone has none and those copies can lag `.agents/`.

## Safety

- Project-scoped process cleanup only. Never `pkill`/`killall` Java, Electron, ADB, or scrcpy globally; match this project's exact executable or JAR paths.
- Submodules (`solarxr-protocol/`, `bindings-provider/openvr/`), lockfiles, and generated assets: do not modify unless the task requires it. Never edit generated output when a source file or build command exists.
- Validate external input at IPC, network, file, and process boundaries.
- Preserve user data and configuration; prefer recoverable operations over recursive deletion or unverified migrations.
- Never commit or push sensitive information: API keys, tokens, passwords, Wi-Fi credentials, `.env` secrets, personal documents, or full firmware flash dumps (they hold saved Wi-Fi credentials; `firmware_backups/**/*.bin` is git-ignored for this reason). Check staged files and diffs before every commit. If you are unsure whether something is sensitive, stop and ask the owner before committing or pushing.
- Finish with a concise summary: changed files, behavior, verification actually run, remaining limitations.
