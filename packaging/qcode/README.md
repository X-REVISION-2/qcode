# qcode

qcode is an AI coding agent built on [OpenCode](https://github.com/anomalyco/opencode). The npm CLI requires Node.js 18 or newer. It targets Windows and glibc-based Linux on x64 and ARM64, macOS 15, 26, and 27 on Apple silicon, and macOS 15 and 26 on supported Intel Macs.

Install with `npm install --global @xr2/qcode` or `npx @xr2/qcode@latest install`, then run `qcode` in your project directory. For one-off use, run `npx @xr2/qcode@latest`. Manage qcode updates and removal with npm.

## Local models

On Windows and Linux, [install Ollama separately](https://ollama.com/download) and start the application or run `ollama serve` if it is not already running. Download a tool-capable model with `ollama pull <model>`, replacing `<model>` with the model's tag. qcode discovers models at `127.0.0.1:11434`. Open `/ollama` or `/models` to choose one.

On macOS, use `/mlx` to browse and download MLX models through the separately installed Hugging Face CLI (`hf`). Exo is discovered at `http://127.0.0.1:52415/v1` when running locally.

Use `/connect` to connect a provider and `/mhelp` for model guidance.

## Desktop

[qcode Desktop](https://github.com/X-REVISION-2/qcode-desktop/releases/latest) for Apple silicon includes its own server and qcode Editor. Use **qcode / Editor** at the top right or press **⌥⌘A** to switch between a coding session and its local files. The CLI and the embedded web client remain available separately.
