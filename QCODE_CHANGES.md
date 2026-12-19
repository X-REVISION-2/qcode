# qcode changes to OpenCode

This document describes the current working tree relative to OpenCode commit `740bd1d` on the `mlx-library` branch. It includes tracked edits and new, untracked files. OpenCode is maintained by Anomaly and its contributors. The original MIT copyright and license remain in [LICENSE](LICENSE).

## Branding and appearance

- The terminal home screen renders the desktop qcode wordmark with block characters and displays “Built on OpenCode.” The wordmark draws in from the left without delaying input and falls back to plain **qcode** on small terminals. The terminal artwork is in `packages/util/src/qcode-wordmark.ts`.
- The terminal title uses qcode, including session and plugin titles.
- A `qcode` terminal theme supplies orange accent and interaction colors in light and dark modes. It is the default when no theme is configured. Existing theme choices remain available through `/themes`.
- The desktop development build has qcode naming, a separate development application identity and profile, and a qcode theme. The shared UI theme provider accepts a default color scheme. The qcode-specific desktop branding is gated by the development-build flag.
- The desktop new-session screen shows the qcode wordmark, OpenCode credit, and a model-help button. The original OpenCode new-session view remains available when the qcode desktop platform flag is absent.
- The fork README introduces qcode, credits OpenCode, and describes Exo setup while retaining upstream documentation below it.

Relevant files include `packages/tui/src/component/logo.tsx`, `packages/tui/src/routes/home.tsx`, `packages/tui/src/context/theme.tsx`, `packages/tui/src/theme/index.ts`, `packages/ui/src/theme/themes/qcode.json`, `packages/app/src/new-session/view.tsx`, and `packages/desktop/src/main/identity.ts`.

## Terminal model library and help

- `/mlx` opens a searchable Hugging Face library of public, non-gated `mlx-community` repositories. Enter downloads the selected model through the `hf` CLI into the Hugging Face cache. Ctrl+X cancels the selected download and Ctrl+R retries a catalog search. One download runs at a time, and it can continue while the dialog is closed.
- `/mhelp` opens a scrollable guide to local MLX, cloud providers, and OpenCode-hosted models, and shows the selected model when available. On the home prompt, `/mhelp for model help` replaces the model label when no model is selected or the selected model is OpenCode's Big Pickle. This changes the displayed label, not the selected model.
- `/connect` includes Exo when an enabled Exo integration is not already listed. Its entry opens Exo models when they have been discovered, otherwise it displays setup guidance.
- `/models` lists models exposed by the registered local providers along with other available models.

The terminal interface is implemented in `packages/tui/src/component/dialog-mlx-library.tsx`, `mlx-library.ts`, `dialog-model-help.tsx`, and `dialog-integration.tsx`. Commands are registered in `packages/tui/src/app.tsx`.

## Local inference providers

- The built-in Exo provider discovers text models from `http://127.0.0.1:52415/v1/models` and sends requests through Exo's OpenAI-compatible endpoint. Its provider ID is `exo`. The endpoint can be overridden with `providers.exo.settings.baseURL` in OpenCode configuration, including for a reachable remote Exo server.
- Exo catalog entries are exposed as tool-capable. Actual tool-call behavior depends on the model and its chat template.
- A separate `mlx` provider discovers `mlx-community` models from a local MLX LM server on port `52881`, refreshing every five seconds. It uses OpenCode's local provider mechanism and OpenAI-compatible adapter.
- Shared catalog code queries Hugging Face for up to 60 `mlx-community` results sorted by downloads, excludes gated and private entries, validates repository IDs, and supports cancellation.

Provider implementations are in `packages/core/src/plugin/provider/exo.ts` and `mlx.ts`, registered in `packages/core/src/plugin/provider.ts`. Shared model search and constants are in `packages/util/src/qcode-mlx.ts`.

## Tool calls that name no tool

- A call to a tool that does not exist no longer answers with "Please use a tool from the available tool list". The error names the tools the request actually offered and asks the model to continue the task with one of them, instead of stopping to apologise and ask the user what to do. Weaker local models (Exo, MLX) do that after inventing a name such as `skip`; cloud models usually recover from either wording.
- Before failing, a garbled name is repaired the way a garbled input already is: case and separators are ignored, a dropped namespace is restored, and a one-or-two character typo is accepted only when no other tool is as close. The repaired call runs, and its result starts with a `<tool-repair>` note naming the tool that ran so the model learns the right name.

The helpers are `repairToolName` and `unavailableToolMessage` in `packages/util/src/tool-name.ts`. The repair runs in `packages/core/src/plugin/tool-input-repair.ts`; the error is built in `packages/core/src/tool.ts` and `packages/ai/src/tool-runtime.ts`.

## Memory notice in context

- Every root session's system prompt now says that the project has a qcode knowledge vault of saved memories and earlier session notes, and that nothing from it is in context unless the person attaches a document. It asks the assistant to say which memory would help when project history matters, instead of guessing or claiming to remember.
- The notice is a fixed few lines. It lists no memories and reads no vault files, so the vault costs context only when the person attaches a memory to a message. Subagents leave it out because the person cannot attach a document to them.

The text and its instruction source are in `packages/core/src/session/knowledge-instructions.ts`, combined in `packages/core/src/session/context.ts`. A test in `packages/core/test/tool-model-policy.test.ts` covers the root and subagent cases.

## Desktop local-model flow

The qcode desktop development interface adds a **Local models** dialog with MLX and Exo tabs. The MLX tab searches Hugging Face and starts the selected model. The Exo tab lists discovered Exo models and allows selection. The dialog reports loading, cancellation, startup errors, and the active model.

On Apple silicon macOS, the desktop development process can start `mlx_lm.server` on `127.0.0.1:52881`, wait for the selected model to appear, and select it after provider discovery. Startup requires `mlx_lm.server` on PATH. The service handles an occupied port, missing executable, concurrent startup, cancellation, and application exit. This managed startup is gated to the unpackaged qcode desktop development build.

The desktop process exposes model search and startup through IPC. Related changes are in `packages/app/src/providers/models/qcode-models.tsx`, `packages/app/src/runtime/platform/platform.tsx`, `packages/desktop/src/main/service/qcode-mlx.ts`, the desktop IPC files, and the renderer platform adapter. English UI strings were added in `packages/app/src/runtime/i18n/en.ts`.

## Development and verification changes

- Desktop development scripts use the qcode development identity and tolerate environments that cannot change a child process's priority. The desktop package and lockfile add the shared `@opencode/util` workspace dependency.
- Tests were added for Exo provider discovery and the terminal MLX library. Existing terminal theme and desktop identity tests were updated for the new defaults and identity.
- Earlier checks in this chat covered terminal typechecking, theme and model-library tests, Exo provider discovery, the `/connect` and `/models` flows using fixtures, and a live Exo Qwen text response and file-write smoke test. These are historical checks, not a fresh verification of every current working-tree change.
- `packages/cli/hello.txt` is an untracked file containing `Hello.` Its purpose is not established by the current diff.

## Desktop parity with the terminal changes

- The qcode development build uses a **qcode** wordmark made with OpenCode’s geometric letterforms. The first-launch splash draws its outline, and later launches pulse the matching **q** glyph. The new-session screen, About panel, server connection screen, and error screen use the same lettering. Session window titles include **qcode Desktop**.
- Desktop provides **`/mlx`**, **`/mhelp`**, and **`/models`** in the composer. **Model help** shows the current selection and explains local inference, connected cloud providers, and OpenCode-hosted models. The new-session prompt links to model help when no model is selected or when OpenCode's Big Pickle is selected. The underlying selection is preserved.
- **`/mlx`** opens the catalog in **Download only** mode. Enter downloads the highlighted repository through `hf`. One download runs at a time and continues when the dialog closes. Reopen it for the latest status. **Ctrl+X** or **Cancel download** cancels it. **Ctrl+R** or **Retry search** retries a catalog request. **Run locally** retains Desktop's managed MLX LM startup and model selection.
- **Connect an integration** offers an **Exo** shortcut when there is no enabled Exo integration in the picker. It opens the list of discovered Exo models or shows setup guidance when the list is empty. The regular model picker continues to list discovered Exo and MLX models.
- An isolated Desktop development backend uses a dynamically assigned loopback port, so it can start while the OpenCode development port is occupied.

The Desktop parity changes are in the composer, new-session view, session title, provider picker, and local-model dialog in `packages/app/src`, and the managed download and IPC code in `packages/desktop/src`. The untracked CLI smoke-test file listed above has no Desktop equivalent.

Desktop typechecking passed. An Electron smoke test used the live Hugging Face catalog and a mock `hf` command to verify model help, a download continuing after the picker closed, Ctrl+X cancellation, and opening Exo from the integration picker. It exercised Exo's setup guidance without a live Exo model.
