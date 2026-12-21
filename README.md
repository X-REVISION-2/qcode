# qcode

qcode is an MIT-licensed coding agent built on OpenCode.

## Install the CLI

The v1.0.0 release builds are available from [GitHub Releases](https://github.com/X-REVISION-2/qcode/releases/tag/v1.0.0-release). npm installation is available when the matching package has been published.

The npm CLI requires Node.js 18 or newer. It targets Windows and glibc-based Linux on x64 and ARM64. On macOS, it targets 15 Sequoia, 26 Tahoe, and 27 Golden Gate on Apple silicon, and 15 and 26 on supported Intel Macs.

```sh
npm install --global @xr2/qcode
qcode
```

Run `qcode` from your project directory, or use `npx @xr2/qcode@latest` for a one-off launch. See the [release guide](packaging/qcode/RELEASING.md) for building from source.

### Local models on Windows and Linux

[Install Ollama separately](https://ollama.com/download) and start it. Use `ollama pull <model>` with a tool-capable model tag. qcode discovers models at `127.0.0.1:11434`. Choose a model with `/ollama` or `/models`. For cloud providers, use `/connect`.

## OpenCode fork

This repository contains the qcode fork. It is built on [OpenCode](https://github.com/anomalyco/opencode) and retains its original MIT license. The fork defaults to the orange `qcode` theme. If you already use a saved theme, choose `qcode` in `/themes`. To launch it from source, install the Bun version declared in `opencode/package.json`, then run:

```sh
bun install --frozen-lockfile
bun run dev --standalone
```

On macOS, install the [Hugging Face CLI](https://huggingface.co/docs/huggingface_hub/en/guides/cli) (`hf`) for model downloads. Enter `/mlx`, search the `mlx-community` catalog, and press Enter on a model to download it. Ctrl+X cancels the selected download. You can close the view while a download runs. OpenCode's `/models` command continues to select models from configured inference providers. Downloaded files go to the Hugging Face cache on the machine running the TUI. This view manages downloads. Running the weights requires a separate MLX runtime.

In a direct iTerm2 session, open an image from the prompt, conversation, or diff viewer and press **I** for a full-window native preview. Press any key to return to the image dialog. Large images use multipart transfer on iTerm2 3.5 and later.


### qcode Desktop installers

The [release workflow](.github/workflows/qcode-cli.yml) builds DMGs for macOS, NSIS installers for Windows, and AppImage and DEB packages for glibc-based Linux. Each platform has separate x64 and ARM64 installers. The Mac app targets macOS 15, 26, and 27 on Apple silicon and macOS 15 and 26 on supported Intel Macs. Desktop bundles its backend and can run without Node.js or Bun installed. See the [release guide](packaging/qcode/RELEASING.md) for local installer builds and signing.

### qcode Desktop development build

The local OpenCode fork also includes the Electron desktop app. From the `opencode/` checkout:

```sh
bun install --frozen-lockfile
bun run --cwd packages/desktop dev
```

The launcher uses the qcode Desktop name and a dedicated Electron profile. The desktop app uses the OpenCode backend and its conversation storage. The same development command runs on macOS, Windows, and Linux.

Open **Model help** on the new-session screen, or choose **Local models** from the regular model picker.

- **Ollama** on Windows and Linux lists models from your separately installed Ollama instance. Start Ollama and pull a model before selecting it in qcode.
- **Exo** on macOS lists text models discovered from your running Exo instance on `127.0.0.1:52415`. Start a model in Exo, then select it in qcode.
- **MLX catalog** on macOS searches Hugging Face's `mlx-community` catalog. On Apple silicon, install `mlx-lm` in a Python environment and launch Desktop from that environment so `mlx_lm.server` is on `PATH`. Selecting a model starts MLX LM on `127.0.0.1:52881`, downloads weights on first use, and selects the model after discovery. Choose a model with a tool-capable chat template for coding tasks.

Desktop starts in qcode's charcoal and orange theme. To apply it to an existing profile, choose **qcode** in **Settings → Appearance**. The standard provider connection flow still handles ChatGPT and Claude.

In the Desktop composer, use `/mhelp` for model help and `/models` for the model picker. On Windows and Linux, `/ollama` opens the Ollama model list. On macOS, `/mlx` downloads MLX weights without starting inference. Download-only mode requires the Hugging Face CLI (`hf`) on `PATH`. A download continues when the dialog closes. Reopen it to check progress or cancel with **Ctrl+X**. **Ctrl+R** retries catalog search. **Connect an integration → Ollama** on Windows and Linux, or **Exo** on macOS, opens local model setup and selection.

### Agent behavior

In qcode Desktop or the web app, open **Settings → Models → Agent behavior**. In the terminal, run `/settings`, search for **Agent behavior**, and use the arrow keys or Enter to switch styles. Changes save automatically on the connected qcode server and apply to subsequent requests in new and existing chats across projects.

- **qcode** restores the default instructions for your model.
- **Claude** outlines complex changes and explains important tradeoffs.
- **Codex** focuses on implementing and testing changes, with short progress updates.
- **Gemini** traces dependencies and checks how changes work across components.

These presets guide the selected model. They keep your provider, model, tools, permissions, and project instructions in place. Use a qcode server that supports agent behavior.

### Model fallback

In the OpenCode-based qcode CLI, run `/fallbacks`. In qcode Desktop, open **Settings → Models → Model fallback order**. Both list the server's available models. Enable the models you want to use as fallbacks, then move your preferred model to the top and save. In the CLI, press Enter to toggle a model, Ctrl+Up or Ctrl+Down to move it, and Ctrl+S to save.

When a provider reports a plan or model quota limit, qcode tries the first compatible model in your list and uses it for the rest of that turn. The replacement receives the session context and completed tool results, and works under the same tool permissions. The next turn starts with the selected model. Adding a model from another provider allows qcode to send that session's context to that provider.


### OpenCode Go account failover

Save two OpenCode Go API keys using provider settings or `/connect`. Leave your primary key active, then select the backup with `/go-failover` in the qcode CLI or **Settings → Models → OpenCode Go failover** in Desktop. Choose **Off** to disable it.

If Go rejects a request for exceeding quota before any output, qcode tries the same model and variant with the backup key before applying your model fallback order. The backup receives the conversation context for that request. A new turn starts with the active key.

### QCode workspace tools in 1.4

Open these commands from the QCode command palette in either client. Use the palette while a draft is open to inspect the draft without changing it.

| Command | Purpose |
| --- | --- |
| `/draft-check` | Check the draft and supported text attachments for likely credentials. Both clients warn before sending recognized credentials. |
| `/context` | Inspect discovered instructions, selected skills, file references and an approximate token count. |
| `/worktrees` | Review worktree branches, dirty paths and tracked upstream divergence. |
| `/activity` | Browse active and recently completed sessions across projects on the connected server. |
| `/scrub-export` | Preview, copy or save a Markdown transcript with recognized credentials masked and optional path masking or tool output. |
| `/pins` | Pin favorite QCode workspace commands and launch them from the pinned list. |
| `/permission-history` | Review recorded interactive tool approval requests and decisions. |
| `/compare` | Compare the open session with another session in the project. |
| `/dev-tasks` | Save user-initiated project development commands, start or stop them, and inspect live output. |

Choose **Glacier** in the theme picker for a navy dark appearance with ice-blue accents and violet syntax. The draft and transcript checks are pattern-based. Review any skipped attachments, and inspect a scrubbed transcript before sharing. Dev task output and running processes belong to the connected server, while saved task definitions persist across restarts.
